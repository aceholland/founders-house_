package org.guideagent.web;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** No action or coordinate API. Every camera session needs fresh native consent. */
@CapacitorPlugin(name = "RiriControl", permissions = {
        @Permission(alias = "camera", strings = { Manifest.permission.CAMERA })
})
public final class RiriControlPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private PluginCall pending;
    private AlertDialog consent;

    private JSObject state() {
        JSObject result = new JSObject();
        result.put("enabled", RiriControlService.current() != null);
        result.put("running", HeadTrackingService.active());
        result.put("reason", HeadTrackingService.statusMessage());
        return result;
    }

    @PluginMethod public void status(PluginCall call) { main.post(() -> call.resolve(state())); }

    @PluginMethod public void settings(PluginCall call) {
        main.post(() -> {
            try {
                getContext().startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
                call.resolve();
            } catch (RuntimeException e) {
                call.reject("Open Android Settings, then Accessibility and Riri hands-free controls.");
            }
        });
    }

    @PluginMethod public void start(PluginCall call) {
        main.post(() -> {
            if (pending != null || HeadTrackingService.active()) { call.reject("Session already requested."); return; }
            if (RiriControlService.current() == null) { call.reject("First enable Riri hands-free controls in Accessibility."); return; }
            pending = call;
            if (getContext().checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                confirm(call);
            } else {
                try { requestPermissionForAlias("camera", call, "cameraGranted"); }
                catch (RuntimeException e) { cancel("Could not request camera permission."); }
            }
        });
    }

    @PermissionCallback private void cameraGranted(PluginCall call) { main.post(() -> confirm(call)); }

    private void confirm(PluginCall call) {
        if (call != pending) return;
        if (getContext().checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            cancel("Allow front camera access to use the Android pointer."); return;
        }
        try {
            Activity activity = (Activity) getContext();
            if (activity.isDestroyed() || activity.isFinishing() || RiriControlService.current() == null) {
                cancel("Return to Riri and check Accessibility access."); return;
            }
            consent = new AlertDialog.Builder(activity)
                    .setTitle("Start Android head pointer?")
                    .setMessage("The front camera stays on above other apps for up to 10 minutes. Face tracking runs locally. " +
                            "Hold a smile on the panel to use Android controls. " +
                            (call.getInt("dwellMs", 0) > 0 ? "Resting on panel buttons also activates them. " : "") +
                            "After Home, aim and smile to select an app. Riri checks the foreground package only. " +
                            "Stop from the panel or lock your phone.")
                    .setNegativeButton("Cancel", (dialog, which) -> cancel("Setup cancelled."))
                    .setOnCancelListener(dialog -> cancel("Setup cancelled."))
                    .setPositiveButton("Start pointer", (dialog, which) -> {
                        if (pending != call) return;
                        pending = null;
                        consent = null;
                        try {
                            HeadTrackingService.request(activity, call.getFloat("threshold", .45f),
                                    call.getInt("holdMs", 600), call.getInt("dwellMs", 0));
                            call.resolve(state());
                        } catch (RuntimeException e) { call.reject("Start the pointer while Riri is visible."); }
                    }).show();
        } catch (RuntimeException e) { cancel("Return to Riri to confirm."); }
    }

    private void cancel(String reason) {
        if (pending != null) { pending.reject(reason); pending = null; }
        if (consent != null) { consent.dismiss(); consent = null; }
    }

    @PluginMethod public void stop(PluginCall call) {
        main.post(() -> {
            cancel("Setup cancelled.");
            HeadTrackingService.stopSession();
            call.resolve(state());
        });
    }

    @Override protected void handleOnDestroy() {
        main.post(() -> { cancel("Setup cancelled."); HeadTrackingService.stopSession(); });
    }
}
