package org.guideagent.web;

import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.SystemClock;
import android.view.WindowManager;
import com.getcapacitor.Plugin;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.math.BigDecimal;

/** Reviews an address and amount. Riri never receives a PIN or interprets a result as settlement. */
@CapacitorPlugin(name = "RiriBank")
public final class RiriBankPlugin extends Plugin {
    private AlertDialog dialog;
    private String lastNonce="";
    private String activeNonce="";
    private String cancelledNonce="";
    // A warning, Stop or screen change can end a review while Android's
    // native confirmation is open. Only dismiss the matching request.
    @PluginMethod public void cancelReview(PluginCall call) {
        final String nonce=call.getString("nonce","");
        if(!nonce.matches("[a-f0-9]{32}")){call.reject("Invalid review");return;}
        getActivity().runOnUiThread(()->{
            cancelledNonce=nonce;
            if(nonce.equals(activeNonce) && dialog!=null)dialog.cancel();
            call.resolve();
        });
    }
    @PluginMethod public void review(PluginCall call) {
        String pa=call.getString("pa",""), pn=call.getString("pn",""), amount=call.getString("amount","");
        String nonce=call.getString("nonce",""), purpose=nonce+"|"+pa+"|"+pn+"|"+amount;
        long expires=call.getLong("expires",0L), remaining=expires-System.currentTimeMillis();
        if (!pa.matches("[a-zA-Z0-9._-]{2,120}@[a-zA-Z][a-zA-Z0-9]{1,63}") ||
            !pn.matches("[\\p{L}\\p{N}\\p{M} .@&()'_-]{1,80}") || pn.trim().isEmpty() ||
            !amount.matches("(0|[1-9][0-9]{0,5})\\.[0-9]{2}") || new BigDecimal(amount).signum()<=0 ||
            !nonce.matches("[a-f0-9]{32}") || !purpose.equals(call.getString("purpose")) ||
            remaining<=0 || remaining>120000) {call.reject("Invalid review");return;}
        final long end=SystemClock.elapsedRealtime()+remaining;
        getActivity().runOnUiThread(()->{
            if(dialog!=null || nonce.equals(lastNonce) || nonce.equals(cancelledNonce) ||
               !getActivity().hasWindowFocus() || ScreenNarrator.active()){
                call.reject("Review unavailable");return;
            }
            HeadTrackingService.stopSession();
            PlaybackCaptionService.stopSession();
            final AlertDialog d=new AlertDialog.Builder(getActivity())
                .setTitle("Open a trusted UPI app?")
                .setMessage("₹"+amount+"\nQR label (unverified): "+pn+"\nAddress: "+pa+"\n\nCheck the bank-verified name and amount in your payment app before approving. Riri cannot confirm settlement.")
                .setNegativeButton("Cancel",(v,button)->finish(call,false))
                .setOnCancelListener(v->finish(call,false))
                .setPositiveButton("Choose UPI app",(v,button)->{
                    lastNonce=nonce;
                    if (nonce.equals(cancelledNonce) || !nonce.equals(activeNonce) ||
                        SystemClock.elapsedRealtime()>=end || ScreenNarrator.active() ||
                        !VoiceCheckPlugin.allowHandoff(getContext(),purpose,call.getString("voiceProof",""))) {
                        call.reject("Fresh review required");return;
                    }
                    Uri link=new Uri.Builder().scheme("upi").authority("pay").appendQueryParameter("pa",pa)
                        .appendQueryParameter("pn",pn).appendQueryParameter("am",amount).appendQueryParameter("cu","INR").build();
                    Intent intent=new Intent(Intent.ACTION_VIEW,link);
                    try {
                        if(intent.resolveActivity(getContext().getPackageManager())==null){call.reject("No UPI app");return;}
                        getActivity().startActivity(Intent.createChooser(intent,"Choose a trusted UPI app"));
                        finish(call,true);
                    } catch(RuntimeException e){call.reject("Could not open app");}
                }).create();
            dialog=d;activeNonce=nonce;
            d.setOnDismissListener(v->{if(dialog==d){dialog=null;activeNonce="";}});
            d.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            d.show();
            d.getButton(AlertDialog.BUTTON_POSITIVE).setFilterTouchesWhenObscured(true);
            d.getWindow().getDecorView().postDelayed(()->{if(d.isShowing())d.cancel();},remaining);
        });
    }
    private void finish(PluginCall call,boolean opened){
        JSObject r=new JSObject();r.put("opened",opened);call.resolve(r);
    }
    @Override protected void handleOnPause(){if(dialog!=null&&dialog.isShowing())dialog.cancel();}
    @Override protected void handleOnDestroy(){if(dialog!=null)dialog.dismiss();}
}
