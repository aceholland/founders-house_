package org.guideagent.web;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Historical Guide source, outside the contest build.
 * Opens the user's UPI app with a upi://pay link and returns the app's response string
 * (for example "txnId=...&Status=SUCCESS"). The UPI PIN is entered by the user inside the UPI
 * app's secure screen; this plugin never sees it.
 */
@CapacitorPlugin(name = "Upi")
public class UpiPlugin extends Plugin {

    @PluginMethod
    public void pay(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.toLowerCase().startsWith("upi://pay")) {
            call.reject("Not a UPI payment link");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        Intent chooser = Intent.createChooser(intent, "Pay with");
        try {
            startActivityForResult(call, chooser, "upiResult");
        } catch (ActivityNotFoundException e) {
            call.reject("No app can handle UPI payments");
        }
    }

    @ActivityCallback
    private void upiResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        Intent data = result.getData();
        String response = data != null ? data.getStringExtra("response") : null;
        ret.put("resultCode", result.getResultCode());
        ret.put("response", response == null ? "" : response);
        call.resolve(ret);
    }
}
