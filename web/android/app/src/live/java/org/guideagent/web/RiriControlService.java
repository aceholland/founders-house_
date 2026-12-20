package org.guideagent.web;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.app.KeyguardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Color;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Point;
import android.graphics.drawable.GradientDrawable;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Live build only. The overlay is the only action surface. There is no bridge
 * for injecting coordinates, enumerating windows, reading text, or queueing
 * actions. The service is idle until a foreground session is confirmed.
 */
public final class RiriControlService extends AccessibilityService {
    private static RiriControlService connected;
    static RiriControlService current() { return connected; }

    private enum Control {
        HOME("Home"), BACK("Back"), RECENT("Recent"), STOP("Stop"),
        UP("Up"), DOWN("Down"), CENTRE("Centre"), MOVE("Move");
        final String label;
        Control(String label) { this.label = label; }
    }
    private final Map<Control, Button> buttons = new LinkedHashMap<>();
    private final Point screen = new Point();
    private final int[] origin = new int[2];
    private WindowManager manager;
    private WindowManager.LayoutParams barParams, dotParams;
    private LinearLayout panel;
    private TextView status;
    private View dot;
    private HeadTrackingService session;
    private HeadPointer pointer;
    private String launcher;
    private long homeRequested, launcherUntil, lastAction;
    private boolean onLauncher;

    @Override protected void onServiceConnected() {
        super.onServiceConnected();
        connected = this;
    }

    @Override public void onAccessibilityEvent(AccessibilityEvent event) {
        if (session == null || event == null || event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        // Intentionally look only at the package name. Another window (also
        // dialogs or the task switcher) disarms all launcher taps immediately.
        CharSequence pkg = event.getPackageName();
        onLauncher = launcher != null && pkg != null && launcher.contentEquals(pkg)
                && homeRequested != 0 && SystemClock.uptimeMillis() - homeRequested <= 3000;
        launcherUntil = onLauncher ? SystemClock.uptimeMillis() + 12000 : 0;
        homeRequested = 0;
        pointer.cancelSelection();
    }

    @Override public void onInterrupt() { if (session != null) session.finish(); }
    private void disconnect() {
        if (connected == this) connected = null;
        if (session != null) session.finish();
    }
    @Override public boolean onUnbind(Intent intent) { disconnect(); return super.onUnbind(intent); }
    @Override public void onDestroy() { disconnect(); super.onDestroy(); }

    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }

    private WindowManager.LayoutParams params(int width, int height, int flags) {
        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(width, height,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_SECURE | flags,
                PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.TOP | Gravity.LEFT;
        return lp;
    }

    void begin(HeadTrackingService owner, HeadPointer tracker) {
        if (session != null || connected != this) throw new IllegalStateException();
        session = owner;
        pointer = tracker;
        lastAction = homeRequested = 0;
        onLauncher = false;
        ResolveInfo home = getPackageManager().resolveActivity(
                new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), PackageManager.MATCH_DEFAULT_ONLY);
        launcher = home == null || home.activityInfo == null ? null : home.activityInfo.packageName;
        if ("android".equals(launcher) || "com.android.systemui".equals(launcher)) launcher = null;
        manager = getSystemService(WindowManager.class);
        manager.getDefaultDisplay().getRealSize(screen);
        panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setBackgroundColor(Color.rgb(31, 29, 29));
        status = new TextView(this);
        status.setGravity(Gravity.CENTER);
        status.setTextColor(Color.WHITE);
        status.setTextSize(14);
        status.setText("Riri · Hold your head still");
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        panel.addView(status);
        LinearLayout row = null;
        for (Control control : Control.values()) {
            if (control.ordinal() % 4 == 0) {
                row = new LinearLayout(this);
                panel.addView(row);
            }
            Button b = new Button(this);
            b.setText(control.label);
            b.setContentDescription(control == Control.RECENT ? "Recent apps" :
                    control == Control.DOWN || control == Control.UP ? "Scroll " + control.label :
                    control == Control.MOVE ? "Move control panel" : control.label);
            b.setTextColor(Color.BLACK);
            b.setSingleLine();
            b.setAllCaps(false);
            b.setTextSize(14);
            b.setPadding(0, 0, 0, 0);
            b.setOnClickListener(v -> execute(control));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, dp(48), 1);
            lp.setMargins(dp(2), dp(2), dp(2), dp(2));
            row.addView(b, lp);
            buttons.put(control, b);
        }
        highlight(null);
        barParams = params(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.WRAP_CONTENT, 0);
        manager.addView(panel, barParams);
        dot = new View(this);
        dot.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        GradientDrawable circle = new GradientDrawable();
        circle.setShape(GradientDrawable.OVAL);
        circle.setColor(Color.argb(200, 255, 191, 216));
        circle.setStroke(dp(3), Color.BLACK);
        dot.setBackground(circle);
        dot.setVisibility(View.INVISIBLE);
        dotParams = params(dp(25), dp(25), WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS);
        manager.addView(dot, dotParams);
    }

    private void highlight(Control aimed) {
        for (Map.Entry<Control, Button> entry : buttons.entrySet()) {
            Control control = entry.getKey();
            entry.getValue().setBackgroundColor(control == aimed ? 0xffffdd69 :
                    control == Control.STOP ? 0xffffafd2 : 0xfffff8ea);
        }
    }

    private Control hit(int x, int y) {
        for (Map.Entry<Control, Button> entry : buttons.entrySet()) {
            View b = entry.getValue();
            b.getLocationOnScreen(origin);
            if (x >= origin[0] && x < origin[0] + b.getWidth()
                    && y >= origin[1] && y < origin[1] + b.getHeight()) return entry.getKey();
        }
        return null;
    }

    private boolean unlocked() {
        return getSystemService(PowerManager.class).isInteractive()
                && !getSystemService(KeyguardManager.class).isKeyguardLocked();
    }

    private void message(String text) {
        if (!text.contentEquals(status.getText())) status.setText(text);
    }

    void frame(HeadTrackingService owner, float faceX, float faceY, float smile, long when) {
        if (session != owner) return;
        if (!unlocked()) { owner.finish(); return; }
        if (SystemClock.uptimeMillis() - when > 350 || !pointer.move(faceX, faceY, smile, when)) {
            if (SystemClock.uptimeMillis() - when > 350) pointer.reset();
            dot.setVisibility(View.INVISIBLE);
            highlight(null);
            message("Riri · Face the phone and hold still");
            return;
        }
        manager.getDefaultDisplay().getRealSize(screen);
        int x = Math.round(screen.x * pointer.x), y = Math.round(screen.y * pointer.y);
        dotParams.x = x - dotParams.width / 2;
        dotParams.y = y - dotParams.height / 2;
        dot.setVisibility(View.VISIBLE);
        manager.updateViewLayout(dot, dotParams);
        Control control = hit(x, y);
        highlight(control);
        panel.getLocationOnScreen(origin);
        boolean canAim = onLauncher && SystemClock.uptimeMillis() < launcherUntil
                && (y < origin[1] || y >= origin[1] + panel.getHeight())
                && y >= dp(42) && y <= screen.y - dp(60) && x > dp(18) && x < screen.x - dp(18);
        message(canAim ? "Riri · Hold a smile to open an app" : "Riri · Aim at a control and smile");
        String target = control != null ? control.name() : canAim ? "launcher" : null;
        if (!pointer.activate(target, control != null, smile, when)) return;
        if (control != null) execute(control);
        else if (canAim && allowAction()) {
            // One intentional selection per Home action. Disarm before dispatch.
            onLauncher = false;
            Path path = new Path();
            path.moveTo(x, y);
            gesture(path, 80);
        }
    }

    private boolean allowAction() {
        if (session == null) return false;
        if (!unlocked()) { session.finish(); return false; }
        long now = SystemClock.uptimeMillis();
        if (now - lastAction < 850) return false;
        lastAction = now;
        return true;
    }

    private void execute(Control control) {
        if (session == null) return;
        if (control == Control.STOP) { session.finish(); return; }
        if (!allowAction()) return;
        onLauncher = false;
        homeRequested = 0;
        switch (control) {
            case HOME:
                homeRequested = SystemClock.uptimeMillis();
                if (!performGlobalAction(GLOBAL_ACTION_HOME)) homeRequested = 0;
                break;
            case BACK: performGlobalAction(GLOBAL_ACTION_BACK); break;
            case RECENT: performGlobalAction(GLOBAL_ACTION_RECENTS); break;
            case DOWN:
            case UP:
                // Swipe wholly outside the control bar and system navigation.
                manager.getDefaultDisplay().getRealSize(screen);
                panel.getLocationOnScreen(origin);
                float top = Math.max(dp(75), origin[1] < screen.y / 2 ? origin[1] + panel.getHeight() + dp(18) : 0);
                float bottom = Math.min(screen.y - dp(85), origin[1] >= screen.y / 2 ? origin[1] - dp(18) : screen.y);
                if (bottom - top < dp(65)) break;
                float from = top + (bottom - top) * .2f, to = top + (bottom - top) * .8f;
                Path swipe = new Path();
                swipe.moveTo(screen.x * .5f, control == Control.DOWN ? to : from);
                swipe.lineTo(screen.x * .5f, control == Control.DOWN ? from : to);
                gesture(swipe, 410);
                break;
            case CENTRE: pointer.reset(); break;
            case MOVE:
                barParams.gravity = Gravity.LEFT | ((barParams.gravity & Gravity.VERTICAL_GRAVITY_MASK) == Gravity.TOP
                        ? Gravity.BOTTOM : Gravity.TOP);
                manager.updateViewLayout(panel, barParams);
                break;
        }
    }

    private void gesture(Path path, int duration) {
        GestureDescription.StrokeDescription stroke = new GestureDescription.StrokeDescription(path, 0, duration);
        dispatchGesture(new GestureDescription.Builder().addStroke(stroke).build(), null, null);
    }

    void end(HeadTrackingService owner) {
        if (session != owner) return;
        session = null;
        for (View v : new View[] { dot, panel }) {
            if (v != null && v.isAttachedToWindow()) {
                try { manager.removeViewImmediate(v); } catch (IllegalArgumentException ignored) {}
            }
        }
        panel = null;
        dot = null;
        status = null;
        buttons.clear();
        launcher = null;
        pointer = null;
    }
}
