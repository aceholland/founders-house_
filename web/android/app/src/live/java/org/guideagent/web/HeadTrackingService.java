package org.guideagent.web;

import android.Manifest;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;

/**
 * Foreground camera session, explicitly started from the live activity only.
 * No restart after death. The lock screen, service disconnect, user Stop,
 * removal from Recents, face loss and the session timer all release the camera.
 */
public final class HeadTrackingService extends Service {
    private static final String STOP = "org.guideagent.web.riri53.STOP_HEAD";
    private static final String CHANNEL = "riri_head_pointer";
    private static final int NOTICE = 13862;
    private static HeadTrackingService running;
    private static boolean requested;
    private static String reason = "";

    private final Handler main = new Handler(Looper.getMainLooper());
    private final BroadcastReceiver lock = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) { finish(); }
    };
    private boolean registered;
    private RiriControlService controls;
    private HeadCamera camera;
    private HeadPointer pointer;
    private long lastFace;

    // All lifecycle and UI mutations run on the main looper.
    static boolean active() { return running != null || requested; }
    static String statusMessage() { return reason; }
    static void request(Context context, float threshold, int hold, int dwell) {
        if (active()) return;
        requested = true;
        reason = "";
        try {
            context.startForegroundService(new Intent(context, HeadTrackingService.class)
                    .putExtra("threshold", threshold).putExtra("hold", hold).putExtra("dwell", dwell));
        } catch (RuntimeException e) {
            requested = false;
            throw e;
        }
    }

    static void stopSession() {
        requested = false;
        if (running != null) running.finish();
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        if (intent == null || STOP.equals(intent.getAction()) || !requested) {
            finish();
            return START_NOT_STICKY;
        }
        requested = false;
        try {
            getSystemService(NotificationManager.class).createNotificationChannel(
                    new NotificationChannel(CHANNEL, getString(R.string.riri_control_channel), NotificationManager.IMPORTANCE_LOW));
            PendingIntent stop = PendingIntent.getService(this, NOTICE,
                    new Intent(this, HeadTrackingService.class).setAction(STOP),
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            Notification notification = new Notification.Builder(this, CHANNEL)
                    .setSmallIcon(android.R.drawable.ic_menu_camera)
                    .setContentTitle("Riri hands-free controls")
                    .setContentText("Front camera active. Tap to stop.")
                    .setContentIntent(stop)
                    .addAction(new Notification.Action.Builder(null, "Stop", stop).build())
                    .setOngoing(true).build();
            startForeground(NOTICE, notification);
            controls = RiriControlService.current();
            if (controls == null || checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED
                    || getSystemService(KeyguardManager.class).isKeyguardLocked()
                    || !getSystemService(PowerManager.class).isInteractive()) {
                reason = "Unlock the phone and check camera and accessibility access.";
                finish();
                return START_NOT_STICKY;
            }
            running = this;
            IntentFilter screenOff = new IntentFilter(Intent.ACTION_SCREEN_OFF);
            if (Build.VERSION.SDK_INT >= 33) registerReceiver(lock, screenOff, Context.RECEIVER_NOT_EXPORTED);
            else registerReceiver(lock, screenOff);
            registered = true;
            pointer = new HeadPointer(intent.getFloatExtra("threshold", .45f),
                    intent.getIntExtra("hold", 600), intent.getIntExtra("dwell", 0));
            controls.begin(this, pointer);
            lastFace = SystemClock.uptimeMillis();
            camera = new HeadCamera(this);
            camera.start();
            main.postDelayed(this::checkTracking, 1000);
            main.postDelayed(() -> fail("The ten-minute session ended. Start again to continue."), 600_000);
        } catch (RuntimeException e) {
            reason = "Hands-free controls could not start. Check Android permissions.";
            finish();
        }
        return START_NOT_STICKY;
    }

    private void checkTracking() {
        if (running != this) return;
        if (SystemClock.uptimeMillis() - lastFace > 30_000) {
            fail("No single face visible for 30 seconds. Try again with better lighting.");
        } else main.postDelayed(this::checkTracking, 1000);
    }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        if (pointer != null) pointer.reset();
    }

    void sample(float x, float y, float smile, long now) {
        main.post(() -> {
            if (running != this) return;
            if (Float.isFinite(x) && Float.isFinite(y)) lastFace = now;
            try { controls.frame(this, x, y, smile, now); }
            catch (RuntimeException e) { fail("The control panel was interrupted."); }
        });
    }

    void fail(String message) {
        main.post(() -> {
            if (running == this) { reason = message; finish(); }
        });
    }

    private void release() {
        if (running == this) running = null;
        main.removeCallbacksAndMessages(null);
        if (registered) { unregisterReceiver(lock); registered = false; }
        if (camera != null) { camera.close(); camera = null; }
        if (controls != null) { controls.end(this); controls = null; }
    }

    void finish() {
        release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override public void onTaskRemoved(Intent rootIntent) { finish(); }
    @Override public void onDestroy() { release(); super.onDestroy(); }
}
