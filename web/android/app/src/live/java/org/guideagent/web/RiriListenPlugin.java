package org.guideagent.web;

import android.Manifest;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.SystemClock;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import java.io.IOException;
import java.io.DataInputStream;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;
import org.json.JSONArray;
import org.vosk.Model;
import org.vosk.Recognizer;

/** Foreground English and Hindi recognition. No speaker model, recording files or network. */
@CapacitorPlugin(name = "RiriListen", permissions = {
    @Permission(alias = "microphone", strings = {Manifest.permission.RECORD_AUDIO})
})
public final class RiriListenPlugin extends Plugin {
    private static final int RATE = 16000;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile Session active;
    private AudioRecord recording;
    private boolean paused;
    // The worker exclusively owns the model and its recognizers. Closing the
    // old model before loading the new one bounds memory on language changes.
    private Model model;
    private String modelLanguage;

    private static String language(PluginCall call) {
        return "hi-IN".equals(call.getString("lang")) ? "hi-IN" : "en-US";
    }

    private static String languageName(String lang) {
        return "hi-IN".equals(lang) ? "Hindi" : "English";
    }

    private void closeModel() {
        Model old = model;
        model = null;
        modelLanguage = null;
        if (old != null) old.close();
    }

    private void loadModel(String lang, Session session) throws Exception {
        if (model != null && lang.equals(modelLanguage)) return;
        closeModel();
        String path = VoiceCapture.speechModel(getContext(), lang);
        if (session != null && active != session) return;
        model = new Model(path);
        modelLanguage = lang;
    }

    private static final class Session {
        final String id;
        final String lang;
        final boolean continuous;
        final boolean commands;
        volatile boolean muted;
        volatile int turn;
        Session(PluginCall call) {
            id = call.getString("id", "");
            lang = language(call);
            continuous = call.getBoolean("continuous", false);
            commands = call.getBoolean("commands", false);
            muted = call.getBoolean("muted", false);
            turn = call.getInt("turn", 0);
        }
    }

    // Fixed, synthetic 16 kHz PCM. Use the full recognizer so an incorrect
    // model or an empty transcription cannot pass this check.
    private String sampleWords(boolean hindi) throws Exception {
        String asset = hindi ? "voice/sample-hi.pcm" : "voice/sample-en.pcm";
        StringBuilder words = new StringBuilder();
        try (Recognizer test = new Recognizer(model, RATE);
             DataInputStream stream = new DataInputStream(getContext().getAssets().open(asset))) {
            byte[] data = new byte[4096];
            int n;
            while ((n = stream.read(data)) != -1) {
                if (n % 2 != 0) {
                    data[n++] = stream.readByte();
                }
                if (test.acceptWaveForm(data, n)) {
                    words.append(new JSONObject(test.getResult()).optString("text", "")).append(' ');
                }
            }
            words.append(new JSONObject(test.getFinalResult()).optString("text", ""));
        }
        String phrase = words.toString().trim();
        if (!phrase.contains(hindi ? "भारत" : "what") || !phrase.contains(hindi ? "राजधानी" : "time")) {
            throw new IOException("Unexpected sample transcript");
        }
        return phrase;
    }

    /** No microphone access, playback, speech events or command dispatch. */
    @PluginMethod public synchronized void healthcheck(PluginCall call) {
        if (active != null || paused || worker.isShutdown()) {
            call.resolve(new JSObject().put("ok", false).put("reason", "End listening and try again."));
            return;
        }
        String lang = language(call);
        String name = languageName(lang);
        worker.execute(() -> {
            try {
                loadModel(lang, null);
                try (Recognizer test = new Recognizer(model, RATE)) {
                    test.acceptWaveForm(new short[RATE], RATE);
                    JSONObject result = new JSONObject(test.getFinalResult());
                    if (!result.has("text") || !result.optString("text").trim().isEmpty()) throw new IOException();
                }
                String transcript = sampleWords("hi-IN".equals(lang));
                call.resolve(new JSObject().put("ok", true).put("reason", name + " sample · " + transcript));
            } catch (Exception | LinkageError ignored) {
                call.resolve(new JSObject().put("ok", false).put("reason", name + " model could not run."));
            }
        });
    }

    @PluginMethod public synchronized void start(PluginCall call) {
        Session next = new Session(call);
        if (paused || worker.isShutdown() || next.id.isEmpty() || active != null
                || getPermissionState("microphone") != PermissionState.GRANTED) {
            call.reject("Microphone not available.");
            return;
        }
        active = next;
        worker.execute(() -> capture(next));
        call.resolve();
    }

    @PluginMethod public synchronized void gate(PluginCall call) {
        Session s = active;
        int turn = call.getInt("turn", 0);
        if (s != null && s.id.equals(call.getString("id")) && turn > s.turn) {
            s.muted = call.getBoolean("muted", true);
            s.turn = turn;
        }
        call.resolve();
    }

    @PluginMethod public synchronized void stop(PluginCall call) {
        if (active != null && active.id.equals(call.getString("id"))) {
            active = null;
            stopRecording();
        }
        call.resolve();
    }

    private synchronized void stopRecording() {
        if (recording == null) return;
        try { recording.stop(); } catch (IllegalStateException ignored) {}
        recording = null;
    }

    private synchronized void publish(Session s, int turn, String text, boolean done, JSONObject result) throws Exception {
        if (active != s || s.muted || s.turn != turn) return;
        JSObject event = new JSObject().put("id", s.id).put("turn", turn)
                .put("text", text).put("final", done);
        if (done && s.commands) {
            // Like Guide's SharedMicWakeWord, inspect only the confidence
            // of each possible prefix word. Never enroll or save audio here.
            JSONArray words = result.optJSONArray("result");
            JSONArray scores = new JSONArray();
            if (words != null) for (int i = 0; i < Math.min(3,words.length()); i++)
                scores.put(words.getJSONObject(i).optDouble("conf",0.0));
            event.put("scores", scores);
        }
        notifyListeners("speech", event);
    }

    private synchronized void end(Session s, String error) {
        if (active != s) return;
        active = null;
        notifyListeners("speech", new JSObject().put("id", s.id).put("end", true).put("error", error));
    }

    private void capture(Session s) {
        if (active != s) return;
        String error = "";
        try {
            loadModel(s.lang, s);
            if (active != s) return;
            try (Recognizer recognizer = new Recognizer(model, RATE)) {
                if (s.commands) recognizer.setWords(true);
                if (active == s) decode(s, recognizer);
            }
        } catch (Exception | LinkageError ignored) {
            error = "Offline " + languageName(s.lang) + " unavailable. Check microphone access or choose the device recognizer.";
        } finally { end(s, error); }
    }

    private void decode(Session s, Recognizer recognizer) throws Exception {
        int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        if (min <= 0 || getPermissionState("microphone") != PermissionState.GRANTED) throw new IOException();
        AudioRecord audio = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE,
                AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, RATE));
        short[] block = new short[RATE/10];
        try {
            synchronized (this) {
                if (active != s) return;
                audio.startRecording();
                recording = audio;
            }
            if (audio.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) throw new IOException();
            int turn = s.turn;
            long after = 0, partialAt = 0, lastSample = SystemClock.elapsedRealtime();
            long timeout = lastSample + 18000;
            String last = "";
            while (active == s) {
                int n = audio.read(block, 0, block.length, AudioRecord.READ_NON_BLOCKING);
                long now = SystemClock.elapsedRealtime();
                if (n < 0 || now - lastSample > 5000) throw new IOException();
                if (n == 0) { Thread.sleep(20); continue; }
                lastSample = now;
                if (turn != s.turn) {
                    turn = s.turn;
                    recognizer.reset();
                    last = "";
                    after = now + 220;
                }
                if (s.muted || now < after) {
                    Arrays.fill(block, (short) 0);
                    timeout = now + 18000;
                    continue;
                }
                if (!s.continuous && now > timeout) break;
                boolean done = recognizer.acceptWaveForm(block, n);
                Arrays.fill(block, (short) 0);
                if (!done && now < partialAt) continue;
                partialAt = now + 200;
                String result = done ? recognizer.getResult() : recognizer.getPartialResult();
                JSONObject parsed = new JSONObject(result);
                String text = parsed.optString(done ? "text" : "partial").trim();
                if (!text.isEmpty() && (done || !text.equals(last))) {
                    publish(s, turn, text, done, parsed);
                    if (done && !s.continuous && s.turn == turn) break;
                }
                last = done ? "" : text;
            }
        } finally {
            Arrays.fill(block, (short) 0);
            stopRecording();
            audio.release();
        }
    }

    @Override protected synchronized void handleOnPause() {
        paused = true;
        if (active != null) end(active, "");
        stopRecording();
    }
    @Override protected synchronized void handleOnResume() { paused = false; }
    @Override protected synchronized void handleOnDestroy() {
        paused = true;
        active = null;
        stopRecording();
        worker.execute(this::closeModel);
        worker.shutdown();
    }
}
