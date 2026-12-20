package org.guideagent.web;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Only a player identifier crosses the bridge. No audio, captions or capture tokens. */
@CapacitorPlugin(name = "RiriCaption")
public final class RiriCaptionPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());

    enum Player {
        YOUTUBE("youtube", "YouTube", "com.google.android.youtube"),
        INSTAGRAM("instagram", "Instagram", "com.instagram.android"),
        VLC("vlc", "VLC", "org.videolan.vlc");
        final String id, title, pkg;
        Player(String id, String title, String pkg) { this.id = id; this.title = title; this.pkg = pkg; }

        static Player named(String id) {
            for (Player p : values()) if (p.id.equals(id)) return p;
            return null;
        }

        int uid(Context context) {
            try {
                PackageManager pm = context.getPackageManager();
                ApplicationInfo info = pm.getApplicationInfo(pkg, 0);
                if (!info.enabled || pm.getLaunchIntentForPackage(pkg) == null ||
                        pm.getPackageInfo(pkg, 0).sharedUserId != null) return -1;
                return info.uid;
            } catch (PackageManager.NameNotFoundException | RuntimeException e) { return -1; }
        }
    }

    private boolean available() {
        return Build.VERSION.SDK_INT >= 29 &&
                getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }

    @PluginMethod public void status(PluginCall call) {
        main.post(() -> {
            JSObject result = new JSObject();
            JSArray installed = new JSArray();
            if (available()) for (Player p : Player.values()) if (p.uid(getContext()) >= 0) installed.put(p.id);
            result.put("available", available());
            result.put("sources", installed);
            result.put("active", PlaybackCaptionService.active());
            result.put("reason", PlaybackCaptionService.reason());
            call.resolve(result);
        });
    }

    @PluginMethod public void start(PluginCall call) {
        main.post(() -> {
            Player player = Player.named(call.getString("source"));
            if (!available()) { call.reject("Picture-in-picture captions need Android 10 or newer and PiP support."); return; }
            if (player == null || player.uid(getContext()) < 0) { call.reject("Choose an installed media player."); return; }
            if (ScreenNarrator.active() || PlaybackCaptionService.active()) {
                call.reject("Finish the other sharing session first."); return;
            }
            try {
                Activity activity = (Activity) getContext();
                if (!activity.hasWindowFocus()) { call.reject("Open Riri to start captions."); return; }
                PlaybackCaptionService.prepare();
                activity.startActivity(new Intent(activity, CaptionActivity.class).putExtra("player", player.id));
                call.resolve();
            } catch (RuntimeException e) {
                PlaybackCaptionService.stopSession();
                call.reject("Captions could not open.");
            }
        });
    }

    @PluginMethod public void stop(PluginCall call) {
        main.post(() -> { PlaybackCaptionService.stopSession(); call.resolve(); });
    }
}
