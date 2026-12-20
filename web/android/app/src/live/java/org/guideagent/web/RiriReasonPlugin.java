package org.guideagent.web;

import android.app.Activity;
import android.app.ActivityManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Message;
import android.os.Messenger;
import android.os.Process;
import android.os.RemoteException;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/** On-demand, text-only bridge. A model response can only resolve the call
 * that requested it. No model output is ever reissued as a command here. */
@CapacitorPlugin(name = "RiriReason")
public final class RiriReasonPlugin extends Plugin {
    private static final long IDLE_MS = 30_000;
    private static final long TIMEOUT_MS = 90_000;
    private static final long RESERVE = 512L * 1024 * 1024;
    // Also serializes staged copies across recreation of the activity.
    private static final ExecutorService FILES = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Messenger replies = new Messenger(new Handler(Looper.getMainLooper(), this::receive));
    private Context app;
    private File root;
    // State belongs to the main looper. Only the copy's cancel flag crosses threads.
    private boolean paused, destroyed, pickerOpen, loaded;
    private AtomicBoolean copying;
    private ServiceConnection connection;
    private Messenger service;
    private PluginCall pending;
    private int serial;
    private final Runnable idle = this::unbind;
    private final Runnable timeout = () -> fail("Gemma took too long. Try a shorter question.");

    @Override public void load() {
        app = getContext().getApplicationContext();
        root = app.getNoBackupFilesDir();
        File leftover = RiriReasonModel.stage(root);
        FILES.execute(leftover::delete);
    }

    private boolean busy() { return pending != null || pickerOpen || copying != null; }

    private boolean ready(PluginCall call) {
        if (destroyed || paused) {
            call.reject("Keep Riri open to use the local model.");
            return false;
        }
        if (busy()) {
            call.reject("Wait for the current task or stop it first.");
            return false;
        }
        return true;
    }

    @PluginMethod public void status(PluginCall call) {
        main.post(() -> {
            ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
            app.getSystemService(ActivityManager.class).getMemoryInfo(memory);
            call.resolve(new JSObject()
                    .put("installed", RiriReasonModel.installed(root))
                    .put("loaded", loaded)
                    .put("busy", busy())
                    .put("model", RiriReasonModel.NAME)
                    .put("modelBytes", RiriReasonModel.BYTES)
                    .put("freeBytes", root.getUsableSpace())
                    .put("totalBytes", memory.totalMem)
                    .put("availableBytes", memory.availMem));
        });
    }

    @PluginMethod public void importModel(PluginCall call) {
        main.post(() -> {
            if (!ready(call)) return;
            if (RiriReasonModel.installed(root)) {
                call.resolve(new JSObject().put("installed", true));
                return;
            }
            if (root.getUsableSpace() < RiriReasonModel.BYTES + RESERVE) {
                call.reject("Free at least 4.2 GB on the phone before importing Gemma.");
                return;
            }
            try {
                pickerOpen = true;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                        .setType("*/*").addCategory(Intent.CATEGORY_OPENABLE)
                        .putExtra(Intent.EXTRA_LOCAL_ONLY, true)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivityForResult(call, intent, "modelPicked");
            } catch (RuntimeException ignored) {
                pickerOpen = false;
                call.reject("The Android document picker is unavailable.");
            }
        });
    }

    @ActivityCallback private void modelPicked(PluginCall call, ActivityResult result) {
        pickerOpen = false;
        if (call == null) return;
        Intent intent = result.getData();
        if (destroyed || result.getResultCode() != Activity.RESULT_OK || intent == null) {
            call.resolve(new JSObject().put("installed", false));
            return;
        }
        Uri uri = intent.getData();
        if (uri == null || !"content".equals(uri.getScheme())) {
            call.reject("Choose the local Gemma model from Files.");
            return;
        }
        AtomicBoolean cancel = new AtomicBoolean();
        copying = cancel;
        FILES.execute(() -> copy(call, uri, cancel));
    }

    private void copy(PluginCall call, Uri uri, AtomicBoolean cancel) {
        String failure = null;
        try (InputStream stream = app.getContentResolver().openInputStream(uri)) {
            if (stream == null) throw new IOException();
            RiriReasonModel.verifyAndInstall(stream, root, RiriReasonModel.BYTES, RiriReasonModel.SHA256,
                    cancel::get, bytes -> main.post(() -> {
                        if (copying == cancel && !cancel.get()) {
                            notifyListeners("progress", new JSObject().put("bytes", bytes)
                                    .put("total", RiriReasonModel.BYTES));
                        }
                    }));
        } catch (RiriReasonModel.InvalidModel ignored) {
            failure = "Wrong or incomplete file. Select the verified " + RiriReasonModel.NAME + " download.";
        } catch (IOException | RuntimeException ignored) {
            failure = cancel.get() ? "Import stopped." : "Import failed. Check local file access and free storage.";
        }
        final String error = failure;
        main.post(() -> {
            if (copying == cancel) copying = null;
            if (destroyed) return;
            if (error != null) call.reject(error);
            else call.resolve(new JSObject().put("installed", true));
        });
    }

    @PluginMethod public void removeModel(PluginCall call) {
        main.post(() -> {
            if (!ready(call)) return;
            unbind();
            File installed = RiriReasonModel.path(root);
            if (installed.exists() && !installed.delete()) {
                call.reject("Could not remove the private Gemma copy.");
                return;
            }
            call.resolve();
        });
    }

    @PluginMethod public void ask(PluginCall call) {
        main.post(() -> {
            if (!ready(call)) return;
            String input = call.getString("prompt", "").trim();
            if (input.isEmpty() || input.length() > RiriReasonModel.MAX_PROMPT || input.indexOf('\0') >= 0) {
                call.reject("Enter a short question, up to 2,400 characters.");
                return;
            }
            if (!RiriReasonModel.installed(root)) {
                call.reject("Import the Gemma 4 E4B model first.");
                return;
            }
            main.removeCallbacks(idle);
            pending = call;
            serial++;
            main.postDelayed(timeout, TIMEOUT_MS);
            if (service != null) { send(); return; }
            ServiceConnection candidate = new ServiceConnection() {
                @Override public void onServiceConnected(ComponentName name, IBinder binder) {
                    if (connection != this || pending == null) return;
                    service = new Messenger(binder);
                    send();
                }
                private void lost() {
                    if (connection == this) fail("The local model stopped. Riri’s other tools remain available.");
                }
                @Override public void onServiceDisconnected(ComponentName name) { lost(); }
                @Override public void onBindingDied(ComponentName name) { lost(); }
                @Override public void onNullBinding(ComponentName name) { lost(); }
            };
            connection = candidate;
            try {
                if (!app.bindService(new Intent(app, RiriReasonService.class), candidate, Context.BIND_AUTO_CREATE)) {
                    fail("The local reasoning service could not open.");
                }
            } catch (RuntimeException ignored) {
                fail("The local reasoning service is unavailable.");
            }
        });
    }

    private void send() {
        Message question = Message.obtain(null, RiriReasonService.ASK, serial, 0);
        question.replyTo = replies;
        Bundle data = new Bundle();
        data.putString(RiriReasonService.TEXT, pending.getString("prompt", "").trim());
        question.setData(data);
        try { service.send(question); }
        catch (RemoteException ignored) { fail("The local model disconnected."); }
    }

    private boolean receive(Message message) {
        if (message.sendingUid != Process.myUid() || message.arg1 != serial || connection == null) return true;
        if (message.what == RiriReasonService.FAILED) {
            fail(message.getData().getString(RiriReasonService.TEXT, "The answer was interrupted."));
            return true;
        }
        if (pending == null || paused || destroyed) return true;
        if (message.what == RiriReasonService.LOADED) {
            loaded = true;
        } else if (message.what == RiriReasonService.ANSWER) {
            String text = message.getData().getString(RiriReasonService.TEXT, "");
            main.removeCallbacks(timeout);
            PluginCall done = pending;
            pending = null;
            main.postDelayed(idle, IDLE_MS);
            done.resolve(new JSObject().put("text", text));
        }
        return true;
    }

    private void unbind() {
        main.removeCallbacks(idle);
        main.removeCallbacks(timeout);
        loaded = false;
        if (service != null) {
            try { service.send(Message.obtain(null, RiriReasonService.STOP)); } catch (RemoteException ignored) {}
            service = null;
        }
        if (connection != null) {
            try { app.unbindService(connection); } catch (IllegalArgumentException ignored) {}
            connection = null;
        }
    }

    private void fail(String reason) {
        PluginCall old = pending;
        pending = null;
        unbind();
        if (old != null) old.reject(reason);
    }

    private void cancel() {
        if (copying != null) copying.set(true);
        fail("Local reasoning stopped.");
    }

    @PluginMethod public void stop(PluginCall call) {
        main.post(() -> { cancel(); call.resolve(); });
    }
    @Override protected void handleOnResume() { paused = false; }
    @Override protected void handleOnPause() { paused = true; cancel(); }
    @Override protected void handleOnDestroy() { destroyed = true; cancel(); }
}
