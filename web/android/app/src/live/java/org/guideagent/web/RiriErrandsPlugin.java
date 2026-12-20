package org.guideagent.web;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.KeyguardManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.WindowManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** No account access or arbitrary intents. The provider retains all booking,
 * price, vehicle, substitution, payment and delivery decisions. */
@CapacitorPlugin(name="RiriErrands")
public final class RiriErrandsPlugin extends Plugin {
    private enum Provider {
        UBER("uber","Uber","ride","com.ubercab"),
        BLINKIT("blinkit","Blinkit","shop","com.grofers.customerapp"),
        FLIPKART("flipkart","Flipkart","shop","com.flipkart.android"),
        SWIGGY("swiggy","Swiggy","meal","in.swiggy.android"),
        ZOMATO("zomato","Zomato","meal","com.application.zomato");
        final String id, label, kind, pkg;
        Provider(String id, String label, String kind, String pkg) {
            this.id=id; this.label=label; this.kind=kind; this.pkg=pkg;
        }
    }
    private final Handler main = new Handler(Looper.getMainLooper());
    private PluginCall pending;
    private AlertDialog review;
    private final Runnable expiry = () -> finish(false);

    private boolean installed(Provider provider) {
        return getContext().getPackageManager().getLaunchIntentForPackage(provider.pkg) != null;
    }
    private boolean unlocked() {
        return getContext().getSystemService(PowerManager.class).isInteractive() &&
                !getContext().getSystemService(KeyguardManager.class).isKeyguardLocked() &&
                !ScreenNarrator.active() && !PlaybackCaptionService.active();
    }
    @PluginMethod public void available(PluginCall call) {
        JSArray providers = new JSArray();
        for (Provider p : Provider.values()) if (installed(p)) providers.put(p.id);
        JSObject result = new JSObject();
        result.put("providers", providers);
        call.resolve(result);
    }

    private String clean(PluginCall call, String key, int max) {
        String value = call.getString(key,"").trim();
        if (value.isEmpty() || value.length() > max || value.matches("(?s).*[\\p{Cc}\\p{Cf}].*"))
            throw new IllegalArgumentException();
        return value;
    }
    private Intent launch(Provider provider, String pickup, String destination) {
        if (!installed(provider)) return null;
        if (provider != Provider.UBER) return getContext().getPackageManager().getLaunchIntentForPackage(provider.pkg);
        // Uber's Android standard deep link, constrained to its installed app.
        // https://developer.uber.com/docs/riders/ride-requests/tutorials/deep-links/introduction
        Uri trip = new Uri.Builder().scheme("uber").authority("riderequest")
                .appendQueryParameter("action", "setPickup")
                .appendQueryParameter("pickup[formatted_address]", pickup)
                .appendQueryParameter("dropoff[formatted_address]", destination).build();
        Intent target = new Intent(Intent.ACTION_VIEW,trip).setPackage(provider.pkg);
        return target.resolveActivity(getContext().getPackageManager()) != null ? target : null;
    }

    @PluginMethod public void review(PluginCall call) {
        main.post(() -> {
            Activity activity = (Activity)getContext();
            if (pending != null || !unlocked() || !activity.hasWindowFocus()) {
                call.reject("Bring Riri to the foreground."); return;
            }
            Provider found = null;
            for (Provider p : Provider.values())
                if (p.id.equals(call.getString("provider")) && p.kind.equals(call.getString("kind"))) found = p;
            if (found == null) { call.reject("Choose a supported provider."); return; }
            final Provider provider = found;
            try {
                boolean ride = provider == Provider.UBER;
                String pickup = ride ? clean(call,"pickup",180) : "";
                String destination = ride ? clean(call,"destination",180) : "";
                String summary = clean(call,"summary",2800);
                if (ride && pickup.equalsIgnoreCase(destination)) throw new IllegalArgumentException();
                long expires = call.getLong("expires",0L);
                long remaining = expires - System.currentTimeMillis();
                if (remaining <= 0 || remaining > 90_000) throw new IllegalArgumentException();
                if (launch(provider,pickup,destination)==null) { call.reject("Provider unavailable for this handoff."); return; }
                long deadline = SystemClock.elapsedRealtime() + remaining;
                String disclosure = ride
                        ? "Share only these addresses with Uber?\nFrom " + pickup + "\nTo " + destination +
                            "\nVerify both pins, fare and vehicle access in Uber. No booking is made."
                        : "Open the app without sending this list? Enter and check your selections there. No order is placed.";
                pending = call;
                review = new AlertDialog.Builder(activity)
                        .setTitle("Open " + provider.label + "?")
                        .setMessage(disclosure + "\n\n" + summary)
                        .setNegativeButton("Cancel",(d,w)->finish(false))
                        .setOnCancelListener(d->finish(false))
                        .setPositiveButton("Open "+provider.label,(d,w)->{
                            if (pending != call) return;
                            if (review == null || !review.isShowing() || !review.getWindow().getDecorView().hasWindowFocus() ||
                                    SystemClock.elapsedRealtime() >= deadline || System.currentTimeMillis() >= expires || !unlocked()) {
                                finish(false); return;
                            }
                            try {
                                Intent target = launch(provider,pickup,destination);
                                if (target == null || !provider.pkg.equals(target.getComponent() == null ?
                                        target.getPackage() : target.getComponent().getPackageName())) { finish(false); return; }
                                activity.startActivity(target);
                                finish(true);
                            } catch (RuntimeException e) { finish(false); }
                        }).create();
                review.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                review.show();
                review.getButton(AlertDialog.BUTTON_POSITIVE).setFilterTouchesWhenObscured(true);
                main.postDelayed(expiry,remaining);
            } catch (RuntimeException e) {
                if (pending == call) finish(false);
                else call.reject("Review your details again.");
            }
        });
    }
    private void finish(boolean opened) {
        main.removeCallbacks(expiry);
        if (review != null) { review.dismiss(); review=null; }
        if (pending != null) {
            JSObject out = new JSObject(); out.put("opened",opened);
            pending.resolve(out); pending=null;
        }
    }
    @PluginMethod public void cancel(PluginCall call) { main.post(()-> {finish(false);call.resolve();}); }
    @Override protected void handleOnPause() { main.post(expiry); }
    @Override protected void handleOnDestroy() { main.post(expiry); }
}
