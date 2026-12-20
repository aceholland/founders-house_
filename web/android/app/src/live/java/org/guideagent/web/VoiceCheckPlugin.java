package org.guideagent.web;

import android.Manifest;
import android.content.Context;
import android.os.SystemClock;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import java.util.Arrays;
import java.util.UUID;

/** Optional local speaker check. A successful comparison can only unlock the
 * next matching review in a UPI app. It cannot approve or send a payment. */
@CapacitorPlugin(name = "VoiceCheck", permissions = {
    @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
})
public final class VoiceCheckPlugin extends Plugin {
    private static final Object LOCK = new Object();
    private static final VoiceApproval APPROVAL = new VoiceApproval();
    private static final String MIC = "microphone";
    private final VoiceSamples samples = new VoiceSamples();
    private long sampleDeadline;
    private boolean paused;
    private VoiceCapture active;
    private Challenge issued;
    private boolean running;

    private static final class Challenge {
        final String id = UUID.randomUUID().toString();
        final String phrase = VoiceCapture.issue();
        final long until = SystemClock.elapsedRealtime() + 90000;
        final String purpose;
        final boolean enroll;
        Challenge(String purpose, boolean enroll) { this.purpose = purpose; this.enroll = enroll; }
    }

    private static ProtectedFile storage(Context context) {
        return new ProtectedFile(context, "riri.owner.voice.v1");
    }

    static boolean allowHandoff(Context context, String purpose, String proof) {
        synchronized (LOCK) {
            try {
                if (storage(context).exists()) {
                    return APPROVAL.take(purpose, proof, SystemClock.elapsedRealtime());
                }
                APPROVAL.clear();
                return proof != null && proof.isEmpty();
            } catch (Exception e) {
                APPROVAL.clear();
                return false;
            }
        }
    }

    @PluginMethod public void status(PluginCall call) {
        synchronized (LOCK) {
            try {
                boolean enrolled = storage(getContext()).exists();
                call.resolve(new JSObject().put("state", enrolled ? "enrolled" : "off"));
            } catch (Exception e) { call.reject("Voice storage unavailable."); }
        }
    }

    @PluginMethod public void issue(PluginCall call) {
        synchronized (LOCK) {
            try {
                if (paused || running || !call.getBoolean("consent", false)
                        || getPermissionState(MIC) != PermissionState.GRANTED) throw new IllegalStateException();
                APPROVAL.clear();
                issued = null;
                String purpose = call.getString("purpose", "");
                boolean enroll = call.getBoolean("enroll", false);
                if (enroll != purpose.isEmpty() || purpose.length() > 1024 ||
                        enroll == storage(getContext()).exists()) throw new IllegalStateException();
                if (!enroll || SystemClock.elapsedRealtime() >= sampleDeadline) samples.clear();
                issued = new Challenge(purpose, enroll);
                call.resolve(new JSObject().put("id", issued.id).put("phrase", issued.phrase));
            } catch (Exception e) { call.reject("Voice check unavailable."); }
        }
    }

    @PluginMethod public void capture(PluginCall call) {
        synchronized (LOCK) {
            Challenge challenge = issued;
            issued = null;
            if (paused || running || challenge == null || !call.getBoolean("consent", false)
                    || !challenge.id.equals(call.getString("id"))
                    || SystemClock.elapsedRealtime() >= challenge.until) {
                call.reject("Voice check expired.");
                return;
            }
            VoiceCapture capture = new VoiceCapture(getContext().getApplicationContext());
            active = capture;
            running = true;
            new Thread(() -> compare(call, challenge, capture), "RiriSpeaker").start();
        }
    }

    private void compare(PluginCall call, Challenge challenge, VoiceCapture capture) {
        float[] probe = null;
        byte[] plain = null;
        JSObject result = null;
        try {
            probe = capture.run(challenge.phrase, () -> {
                synchronized (LOCK) {
                    if (active == capture && !paused) {
                        notifyListeners("listening", new JSObject().put("id", challenge.id));
                    }
                }
            });
            synchronized (LOCK) {
                long now = SystemClock.elapsedRealtime();
                if (paused || now >= challenge.until || active != capture || probe == null) {
                    throw new IllegalStateException();
                }
                ProtectedFile file = storage(getContext());
                if (challenge.enroll) {
                    if (file.exists() || !samples.add(probe)) throw new IllegalStateException();
                    sampleDeadline = now + 120000;
                    boolean complete = samples.count == VoiceSamples.ROUNDS;
                    int count = samples.count;
                    if (complete) {
                        plain = samples.template();
                        file.write(plain);
                        samples.clear();
                    }
                    result = new JSObject().put("enrolled", complete).put("samples", count);
                } else {
                    if (!file.exists()) throw new IllegalStateException();
                    plain = file.read();
                    if (!VoiceSamples.matches(plain, probe)) throw new IllegalStateException();
                    result = new JSObject().put("proof", APPROVAL.grant(challenge.purpose, now));
                }
            }
        } catch (Exception | LinkageError e) {
            // Avoid exposing recognizer output, model paths or biometric scores.
        } finally {
            if (probe != null) Arrays.fill(probe, 0);
            if (plain != null) Arrays.fill(plain, (byte) 0);
            synchronized (LOCK) {
                running = false;
                if (active != capture || result == null || paused) {
                    samples.clear();
                    APPROVAL.clear();
                    call.reject("Voice check incomplete.");
                } else call.resolve(result);
                active = null;
            }
        }
    }

    private void reset() {
        issued = null;
        APPROVAL.clear();
        samples.clear();
        if (active != null) active.cancel();
        active = null;
    }

    @PluginMethod public void cancel(PluginCall call) {
        synchronized (LOCK) { reset(); }
        call.resolve();
    }

    @PluginMethod public void revoke(PluginCall call) {
        synchronized (LOCK) {
            if (paused || !call.getBoolean("confirm", false)) {
                call.reject("Confirm deletion first.");
                return;
            }
            reset();
            try { storage(getContext()).erase(); call.resolve(); }
            catch (Exception e) { call.reject("Unable to remove voice data."); }
        }
    }

    @Override protected void handleOnPause() {
        synchronized (LOCK) { paused = true; reset(); }
    }
    @Override protected void handleOnResume() {
        synchronized (LOCK) { paused = false; }
    }
    @Override protected void handleOnDestroy() {
        synchronized (LOCK) { paused = true; reset(); }
    }
}
