package org.guideagent.web;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.media.*;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.*;
import java.io.IOException;
import java.util.Arrays;
import org.json.JSONObject;
import org.vosk.LibVosk;
import org.vosk.LogLevel;
import org.vosk.Model;
import org.vosk.Recognizer;

/** One approved media player per session. AudioPlaybackCapture is the only input:
 * no microphone source, display surface, transcript file or network output. */
public final class PlaybackCaptionService extends Service {
    private static final int RATE = 16000, NOTICE = 403;
    private static final String CHANNEL = "riri_permitted_playback";
    private static final String STOP = "org.guideagent.web.riri53.STOP_CAPTIONS";
    private static volatile boolean requested;
    private static String lastReason = "";
    private static PlaybackCaptionService running;
    private static CaptionActivity viewer;
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile boolean closed;
    private Thread worker;
    private MediaProjection projection;
    private boolean registered;
    private final MediaProjection.Callback revoked = new MediaProjection.Callback() {
        @Override public void onStop() { end("Playback sharing ended."); }
    };
    private final BroadcastReceiver screenOff = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent intent) { end("Screen locked."); }
    };

    static boolean active() { return requested; }
    static String reason() { return lastReason; }
    static void prepare() { requested = true; lastReason = ""; }
    static boolean attach(CaptionActivity activity) {
        if (!requested || viewer != null) return false;
        viewer = activity;
        return true;
    }
    static void detach(CaptionActivity activity) { if (viewer == activity) stopSession(); }
    static void stopSession() { stopSession(""); }
    static void stopSession(String reason) {
        if (!requested && running == null && viewer == null) return;
        requested = false;
        lastReason = reason;
        CaptionActivity view = viewer;
        viewer = null;
        if (running != null) {
            running.release();
            running.stopForeground(STOP_FOREGROUND_REMOVE);
            running.stopSelf();
            running = null;
        }
        if (view != null && !view.isFinishing()) view.finish();
    }

    static PendingIntent stopAction(Context context) {
        return PendingIntent.getService(context, NOTICE,
                new Intent(context, PlaybackCaptionService.class).setAction(STOP),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || STOP.equals(intent.getAction()) || !requested || viewer == null) {
            stopSession();
            stopSelf();
            return START_NOT_STICKY;
        }
        if (running != null) return START_NOT_STICKY;
        running = this;
        try {
            RiriCaptionPlugin.Player player = RiriCaptionPlugin.Player.named(intent.getStringExtra("player"));
            Intent approval = intent.getParcelableExtra("approval");
            if (Build.VERSION.SDK_INT < 29 || player == null || approval == null || ScreenNarrator.active())
                throw new IllegalStateException();
            int uid = player.uid(this);
            if (uid < 0 || checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)
                throw new SecurityException();
            NotificationManager nm = getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Playback captions", NotificationManager.IMPORTANCE_LOW));
            if (!nm.areNotificationsEnabled() || nm.getNotificationChannel(CHANNEL).getImportance() == NotificationManager.IMPORTANCE_NONE)
                throw new SecurityException();
            Notification notice = new Notification.Builder(this, CHANNEL)
                    .setSmallIcon(android.R.drawable.ic_media_play)
                    .setContentTitle("Riri captions · " + player.title)
                    .setContentText("Local English captions and ISL examples. Tap to stop.")
                    .setOngoing(true).setVisibility(Notification.VISIBILITY_SECRET)
                    .setContentIntent(stopAction(this))
                    .addAction(new Notification.Action.Builder(null, "Stop", stopAction(this)).build()).build();
            startForeground(NOTICE, notice);
            IntentFilter filter = new IntentFilter(Intent.ACTION_SCREEN_OFF);
            if (Build.VERSION.SDK_INT >= 33) registerReceiver(screenOff, filter, Context.RECEIVER_NOT_EXPORTED);
            else registerReceiver(screenOff, filter);
            registered = true;
            projection = getSystemService(MediaProjectionManager.class).getMediaProjection(Activity.RESULT_OK, approval);
            projection.registerCallback(revoked, main);
            AudioPlaybackCaptureConfiguration capture = new AudioPlaybackCaptureConfiguration.Builder(projection)
                    .addMatchingUid(uid).addMatchingUsage(AudioAttributes.USAGE_MEDIA).build();
            worker = new Thread(() -> transcribe(capture), "RiriMediaCaptions");
            worker.start();
            main.postDelayed(() -> end("The ten-minute session ended."), 600_000);
        } catch (RuntimeException | LinkageError e) {
            end("Unable to start playback captions. Check sharing and notification permissions.");
        }
        return START_NOT_STICKY;
    }

    private void show(String message, boolean complete) {
        main.post(() -> {
            if (!closed && viewer != null && running == this) viewer.caption(message, complete);
        });
    }

    private boolean permitted() {
        return !closed && !getSystemService(KeyguardManager.class).isKeyguardLocked()
                && getSystemService(PowerManager.class).isInteractive()
                && getSystemService(AudioManager.class).getMode() == AudioManager.MODE_NORMAL;
    }

    private void transcribe(AudioPlaybackCaptureConfiguration capture) {
        try {
            String speech = VoiceCapture.speechModel(this);
            if (!permitted()) { end("Playback sharing interrupted."); return; }
            LibVosk.setLogLevel(LogLevel.WARNINGS);
            try (Model model = new Model(speech); Recognizer recognizer = new Recognizer(model, RATE)) {
                if (closed) return;
                decode(capture, recognizer);
            }
        } catch (Exception | LinkageError e) {
            end("The media player or this device did not provide supported audio.");
        }
    }

    private void decode(AudioPlaybackCaptureConfiguration capture, Recognizer recognizer) throws Exception {
        int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        if (min <= 0) throw new IOException();
        AudioFormat format = new AudioFormat.Builder().setSampleRate(RATE)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_IN_MONO).build();
        AudioRecord audio = new AudioRecord.Builder().setAudioFormat(format)
                .setBufferSizeInBytes(Math.max(min, RATE)).setAudioPlaybackCaptureConfig(capture).build();
        short[] block = new short[RATE / 5];
        try {
            if (!permitted()) { end("Playback sharing interrupted."); return; }
            audio.startRecording();
            if (audio.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) throw new IOException();
            show("Play permitted media with English speech.", false);
            long lastSound = SystemClock.elapsedRealtime(), nextPartial = 0, nextCheck = 0;
            boolean silent = false;
            while (!closed) {
                long now = SystemClock.elapsedRealtime();
                if (now >= nextCheck) {
                    if (!permitted()) { end("Captions stopped for a call or device lock."); return; }
                    nextCheck = now + 200;
                }
                if (now - lastSound > 60_000) { end("No eligible audio. The player may block sharing."); return; }
                if (!silent && now - lastSound > 8000) {
                    silent = true;
                    show("Waiting for audio. Some media blocks sharing.", false);
                }
                int n = audio.read(block, 0, block.length, AudioRecord.READ_NON_BLOCKING);
                if (n < 0) throw new IOException();
                if (n == 0) { Thread.sleep(25); continue; }
                for (int i = 0; i < n; i++) {
                    if (Math.abs((int) block[i]) > 64) { lastSound = now; silent = false; break; }
                }
                boolean done = recognizer.acceptWaveForm(block, n);
                Arrays.fill(block, (short) 0);
                if (!done && now < nextPartial) continue;
                nextPartial = now + 300;
                String json = done ? recognizer.getResult() : recognizer.getPartialResult();
                String text = new JSONObject(json).optString(done ? "text" : "partial").trim();
                if (!text.isEmpty()) show(text, done);
            }
        } finally {
            Arrays.fill(block, (short) 0);
            try { audio.stop(); } catch (IllegalStateException ignored) {}
            audio.release();
        }
    }

    private void end(String reason) {
        main.post(() -> { if (running == this && !closed) stopSession(reason); });
    }

    private void release() {
        closed = true;
        main.removeCallbacksAndMessages(null);
        if (worker != null) worker.interrupt();
        if (registered) { unregisterReceiver(screenOff); registered = false; }
        if (projection != null) {
            projection.unregisterCallback(revoked);
            projection.stop();
            projection = null;
        }
    }

    @Override public void onTaskRemoved(Intent root) { if (running == this) stopSession(); }
    @Override public void onDestroy() {
        if (running == this) stopSession();
        super.onDestroy();
    }
}
