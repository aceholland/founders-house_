package org.guideagent.web;

import android.app.*;
import android.content.*;
import android.media.*;
import android.os.*;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.view.WindowManager;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.*;
import static org.guideagent.web.RiriNotificationService.*;

@CapacitorPlugin(name="RiriUpdates")
public final class RiriUpdatesPlugin extends Plugin {
    // Fixed messaging, calendar and route sources only. No finance, system or arbitrary packages.
    private static final String[][] SOURCES = {
        {"com.google.android.apps.messaging","Messages","Messages"},
        {"com.samsung.android.messaging","Samsung Messages","Messages"},
        {"com.whatsapp","WhatsApp","Messages"},
        {"org.thoughtcrime.securesms","Signal","Messages"},
        {"org.telegram.messenger","Telegram","Messages"},
        {"com.google.android.calendar","Google Calendar","Calendar"},
        {"com.samsung.android.calendar","Samsung Calendar","Calendar"},
        {"com.google.android.apps.maps","Google Maps","Routes"}
    };
    private final Handler main = new Handler(Looper.getMainLooper());
    private static AudioAttributes speechAttributes() {
        AudioAttributes.Builder builder = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH);
        if (Build.VERSION.SDK_INT >= 29) builder.setAllowedCapturePolicy(AudioAttributes.ALLOW_CAPTURE_BY_NONE);
        return builder.build();
    }
    private final AudioAttributes attributes = speechAttributes();
    private AudioFocusRequest focus;
    private final Set<String> offered = new HashSet<>();
    private long expires;
    private TextToSpeech tts;
    private AlertDialog dialog;
    private String selected;
    private boolean listening;
    private int generation;
    private final Runnable clearItem = this::clear;
    private final AudioDeviceCallback devices = new AudioDeviceCallback() {
        @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] removedDevices) { if (listening) clear(); }
    };
    private final BroadcastReceiver silence = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) { clear(); }
    };
    private boolean registered;

    private Context context() { return getContext(); }
    private Activity activity() { return (Activity) getContext(); }
    private boolean installed(String id) {
        for (String[] app : SOURCES) if (app[0].equals(id))
            return context().getPackageManager().getLaunchIntentForPackage(id) != null;
        return false;
    }
    private boolean ready() { return current != null && granted(context()) && unlocked(context()); }
    private void check() {
        if (!activity().hasWindowFocus() || !ready() || ScreenNarrator.active() || PlaybackCaptionService.active())
            throw new IllegalStateException();
    }
    private interface Job { JSObject execute(); }
    private void run(PluginCall call, Job job) {
        main.post(() -> {
            try { call.resolve(job.execute()); }
            catch (RuntimeException e) { clear(); call.reject("Updates unavailable. Check access, unlock your phone and refresh."); }
        });
    }
    private JSObject state() {
        Context c = context();
        SharedPreferences p = prefs(c);
        boolean granted = granted(c);
        if (!granted && !p.getAll().isEmpty()) disable(c);
        JSObject result = new JSObject();
        JSArray apps = new JSArray();
        for (String[] app : SOURCES) {
            if (!installed(app[0])) {
                if (p.contains("allow."+app[0])) {
                    removeSource(app[0]);
                    p.edit().remove("allow."+app[0]).apply();
                    if (!hasSources()) disable(c);
                }
                continue;
            }
            JSObject row = new JSObject();
            row.put("id", app[0]); row.put("name", app[1]); row.put("category", app[2]);
            row.put("allowed", p.getLong("allow."+app[0],0) > 0);
            apps.put(row);
        }
        result.put("apps", apps);
        result.put("revision", revision);
        result.put("granted", granted); result.put("ready", ready());
        result.put("quiet", quiet(c)); result.put("headphones", privateAudio());
        result.put("from", p.getInt("from", 1320)); result.put("until", p.getInt("until", 420));
        result.put("daily", p.getInt("daily",-1));
        result.put("canRemind", c.getSystemService(NotificationManager.class).areNotificationsEnabled());
        return result;
    }
    private boolean hasSources() {
        return prefs(context()).getAll().keySet().stream().anyMatch(k -> k.startsWith("allow."));
    }
    @PluginMethod public void status(PluginCall call) { run(call, this::state); }
    @PluginMethod public void settings(PluginCall call) {
        run(call, () -> {
            clear();
            boolean reminders = call.getBoolean("reminders", false);
            Intent i = new Intent(reminders ? Settings.ACTION_APP_NOTIFICATION_SETTINGS : Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            if (reminders) i.putExtra(Settings.EXTRA_APP_PACKAGE, context().getPackageName());
            activity().startActivity(i);
            return new JSObject();
        });
    }
    @PluginMethod public void off(PluginCall call) {
        run(call, () -> { clear(); disable(context()); return state(); });
    }
    @PluginMethod public void stop(PluginCall call) {
        run(call, () -> { clear(); return new JSObject(); });
    }
    @PluginMethod public void allow(PluginCall call) {
        run(call, () -> {
            String id = call.getString("id", "");
            boolean on = call.getBoolean("on", false);
            if (!installed(id)) throw new IllegalArgumentException();
            if (on) check();
            clear();
            removeSource(id);
            SharedPreferences.Editor editor = prefs(context()).edit();
            if (on) editor.putLong("allow."+id, System.currentTimeMillis());
            else editor.remove("allow."+id);
            editor.apply();
            if (!hasSources()) disable(context());
            return state();
        });
    }
    @PluginMethod public void timing(PluginCall call) {
        run(call, () -> {
            check(); clear();
            int from = call.getInt("from",-1), until = call.getInt("until",-1), daily = call.getInt("daily",-1);
            if (!hasSources() || from < 0 || from > 1439 || until < 0 || until > 1439 || daily < -1 || daily > 1439 ||
                    (daily >= 0 && (!context().getSystemService(NotificationManager.class).areNotificationsEnabled()
                            || UpdatePrivacy.quiet(daily, from, until)))) throw new IllegalArgumentException();
            prefs(context()).edit().putInt("from",from).putInt("until",until).putInt("daily",daily).apply();
            RiriDigestReminder.schedule(context());
            return state();
        });
    }
    @PluginMethod public void snapshot(PluginCall call) {
        run(call, () -> {
            check(); clear();
            String filter = call.getString("sender","").trim();
            if (filter.length() > 75) throw new IllegalArgumentException();
            JSArray updates = new JSArray();
            for (Item item : current.read(null, filter)) {
                offered.add(item.handle.id);
                JSObject row = new JSObject();
                row.put("id",item.handle.id); row.put("source",item.handle.source); row.put("at",item.handle.at);
                updates.put(row);
            }
            JSObject out = new JSObject();
            expires = SystemClock.elapsedRealtime() + 60_000;
            out.put("revision", revision);
            out.put("items", updates); out.put("at",System.currentTimeMillis());
            return out;
        });
    }
    private Item selectedItem() {
        if (selected == null || !ready()) return null;
        List<Item> fresh = current.read(selected, "");
        return fresh.size() == 1 ? fresh.get(0) : null;
    }
    @PluginMethod public void review(PluginCall call) {
        run(call, () -> {
            check();
            String id = call.getString("id","");
            if (SystemClock.elapsedRealtime() >= expires || !offered.contains(id)) throw new IllegalStateException();
            clear();
            selected = id;
            Item item = selectedItem();
            if (item == null) { clear(); throw new IllegalStateException(); }
            invalidate = clearItem;
            IntentFilter f = new IntentFilter(Intent.ACTION_SCREEN_OFF);
            f.addAction(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
            if (Build.VERSION.SDK_INT >= 33) context().registerReceiver(silence, f, Context.RECEIVER_NOT_EXPORTED);
            else context().registerReceiver(silence, f);
            registered = true;
            context().getSystemService(AudioManager.class).registerAudioDeviceCallback(devices, main);
            dialog = new AlertDialog.Builder(activity()).setTitle(item.sender)
                    .setMessage("Current notification. Check your surroundings before showing its text.")
                    .setPositiveButton("Show text", null).setNeutralButton("Read privately",null)
                    .setNegativeButton("Close",null).create();
            dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            dialog.setOnDismissListener(d -> { if (d == dialog) clear(); });
            dialog.show();
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setFilterTouchesWhenObscured(true);
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setFilterTouchesWhenObscured(true);
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
                try {
                    Item fresh = selectedItem();
                    if (fresh == null) clear(); else dialog.setMessage(fresh.text);
                } catch (RuntimeException e) { clear(); }
            });
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setEnabled(privateAudio() && !quiet(context()));
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(v -> speak());
            main.postDelayed(guardTask, 300);
            main.postDelayed(clearItem,45_000);
            return new JSObject();
        });
    }

    private boolean privateAudio() {
        if (Build.VERSION.SDK_INT < 33) return false;
        try {
            AudioManager manager = context().getSystemService(AudioManager.class);
            if (manager.getMode() != AudioManager.MODE_NORMAL || (focus == null && manager.isMusicActive())) return false;
            List<AudioDeviceInfo> routed = manager.getAudioDevicesForAttributes(attributes);
            if (routed.size() != 1) return false;
            int type = routed.get(0).getType();
            return type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
                    type == AudioDeviceInfo.TYPE_USB_HEADSET || type == AudioDeviceInfo.TYPE_BLE_HEADSET ||
                    type == AudioDeviceInfo.TYPE_HEARING_AID;
        } catch (RuntimeException e) { return false; }
    }
    private void guard() {
        if (dialog == null) return;
        try {
            if (!ready() || !current.contains(selected) || ScreenNarrator.active() || PlaybackCaptionService.active() ||
                    !dialog.getWindow().getDecorView().hasWindowFocus() ||
                    (listening && (!privateAudio() || quiet(context())))) { clear(); return; }
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setEnabled(!listening && privateAudio() && !quiet(context()));
            main.postDelayed(guardTask, 300);
        } catch (RuntimeException e) { clear(); }
    }

    private void speak() {
        if (listening || !ready() || !privateAudio() || quiet(context()) || dialog == null) return;
        listening = true;
        int session = generation;
        dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setEnabled(false);
        tts = new TextToSpeech(context(), result -> main.post(() -> {
            if (session != generation) return;
            try {
                if (result != TextToSpeech.SUCCESS || !privateAudio() || quiet(context())) { clear(); return; }
                Item item = selectedItem();
                if (item == null) { clear(); return; }
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String id) {}
                    @Override public void onDone(String id) { main.post(() -> {if (session == generation) clear();}); }
                    @Override public void onError(String id) { onDone(id); }
                });
                String language = item.text.matches(".*[\\u0900-\\u097f].*") ? "hi" : "en";
                for (Voice voice : tts.getVoices()) {
                    if (voice.isNetworkConnectionRequired() || !language.equals(voice.getLocale().getLanguage())) continue;
                    if (tts.setVoice(voice) != TextToSpeech.SUCCESS ||
                            tts.setAudioAttributes(attributes) != TextToSpeech.SUCCESS) continue;
                    focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                            .setAudioAttributes(attributes)
                            .setOnAudioFocusChangeListener(change -> { if (change < 0 && session == generation) clear(); }, main)
                            .build();
                    if (context().getSystemService(AudioManager.class).requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED ||
                            !privateAudio() || !ready() || ScreenNarrator.active() || PlaybackCaptionService.active() ||
                            tts.speak(item.sender+". "+item.text, TextToSpeech.QUEUE_FLUSH, null, "private") != TextToSpeech.SUCCESS)
                        clear();
                    return;
                }
                dialog.setMessage("No matching offline voice. Use Show text.");
            } catch (RuntimeException e) { clear(); }
        }));
    }

    private void clear() {
        generation++;
        main.removeCallbacks(guardTask);
        main.removeCallbacks(clearItem);
        offered.clear();
        expires = 0;
        if (invalidate == clearItem) invalidate = null;
        selected = null;
        if (registered) {
            context().unregisterReceiver(silence);
            context().getSystemService(AudioManager.class).unregisterAudioDeviceCallback(devices);
            registered = false;
        }
        listening = false;
        if (tts != null) { tts.stop(); tts.shutdown(); tts = null; }
        if (focus != null) {
            context().getSystemService(AudioManager.class).abandonAudioFocusRequest(focus);
            focus = null;
        }
        if (dialog != null) { AlertDialog old = dialog; dialog = null; old.dismiss(); }
    }
    private final Runnable guardTask = this::guard;
    @Override protected void handleOnPause() { main.post(clearItem); }
    @Override protected void handleOnDestroy() { main.post(clearItem); }
}
