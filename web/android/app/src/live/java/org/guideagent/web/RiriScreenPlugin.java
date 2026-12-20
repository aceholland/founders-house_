package org.guideagent.web;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.Intent;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.*;

@CapacitorPlugin(name="RiriScreen",permissions={
    @Permission(alias="notice",strings={Manifest.permission.POST_NOTIFICATIONS}),
    @Permission(alias="playback",strings={Manifest.permission.RECORD_AUDIO})
})
public class RiriScreenPlugin extends Plugin {
    private PluginCall pending;
    private static boolean audio(PluginCall call){return !call.getString("source","").isEmpty();}
    private boolean current(PluginCall call){return call!=null && call==pending;}

    @PluginMethod public void status(PluginCall call){
        getActivity().runOnUiThread(()->{
            JSObject o=new JSObject();
            JSArray sources=new JSArray();
            if(Build.VERSION.SDK_INT>=29)for(RiriCaptionPlugin.Player p:RiriCaptionPlugin.Player.values()){
                if(p.uid(getContext())>=0)sources.put(p.id);
            }
            o.put("sources",sources);
            o.put("active",ScreenNarrator.active());
            o.put("detail",ScreenNarrator.detail());
            o.put("caption",ScreenNarrator.caption());
            o.put("scene",ScreenNarrator.scene());
            o.put("voice",ScreenNarrator.voice());
            call.resolve(o);
        });
    }
    private void reject(PluginCall call,String reason){
        if(!current(call))return;
        pending=null;
        call.reject(reason);
    }
    @PluginMethod public void stop(PluginCall call){
        getActivity().runOnUiThread(()->{
            if(pending!=null)reject(pending,"Sharing cancelled.");
            ScreenNarrator.stopSession(getContext());
            call.resolve();
        });
    }
    @PluginMethod public void start(PluginCall call){
        getActivity().runOnUiThread(()->{
            if(pending!=null||PlaybackCaptionService.active()||ScreenNarrator.active()){
                call.reject("End the current sharing session first.");return;
            }
            RiriCaptionPlugin.Player player=RiriCaptionPlugin.Player.named(call.getString("source"));
            if(audio(call)&&(Build.VERSION.SDK_INT<29||player==null||player.uid(getContext())<0)){
                call.reject("Choose an available video app on Android 10 or newer.");return;
            }
            if(call.getBoolean("cloud",false)&&(!audio(call)||
                    !DeepgramStream.valid(call.getString("endpoint"),call.getString("code")))){
                call.reject("Check your secure transcription relay and access code.");return;
            }
            pending=call;
            if(Build.VERSION.SDK_INT>=33 && getPermissionState("notice")!=PermissionState.GRANTED){
                requestPermissionForAlias("notice",call,"noticePermission");return;
            }
            noticePermission(call);
        });
    }
    @PermissionCallback private void noticePermission(PluginCall call){
        if(!current(call))return;
        if(!getContext().getSystemService(NotificationManager.class).areNotificationsEnabled()){
            reject(call,"Enable notifications for the Stop sharing control.");return;
        }
        if(audio(call)&&getPermissionState("playback")!=PermissionState.GRANTED){
            requestPermissionForAlias("playback",call,"permission");return;
        }
        permission(call);
    }
    @PermissionCallback private void permission(PluginCall call){
        if(!current(call))return;
        if(audio(call)&&getPermissionState("playback")!=PermissionState.GRANTED){
            reject(call,"Android requires audio permission to listen to playback. You can use visual only.");return;
        }
        try{
            MediaProjectionManager pm=getContext().getSystemService(MediaProjectionManager.class);
            startActivityForResult(call,pm.createScreenCaptureIntent(),"consent");
        }catch(RuntimeException e){reject(call,"Screen capture unavailable.");}
    }
    @ActivityCallback private void consent(PluginCall call,ActivityResult result){
        if(!current(call))return;
        if(result.getResultCode()!=Activity.RESULT_OK || result.getData()==null){
            reject(call,"Sharing cancelled.");return;
        }
        if(PlaybackCaptionService.active()||ScreenNarrator.active()){
            reject(call,"Another sharing session is active.");return;
        }
        RiriCaptionPlugin.Player player=RiriCaptionPlugin.Player.named(call.getString("source"));
        if(audio(call)&&(player==null||player.uid(getContext())<0)){
            reject(call,"Video app unavailable.");return;
        }
        try{
            boolean cloud=call.getBoolean("cloud",false);
            long session=ScreenNarrator.prepare(cloud?call.getString("endpoint"):"",
                    cloud?call.getString("code"):"");
            Intent service=new Intent(getContext(),ScreenNarrator.class)
                .putExtra("consent",result.getData()).putExtra("speech",call.getBoolean("speech",true))
                .putExtra("hindi",call.getBoolean("hindi",false))
                .putExtra("offlineCaptions",!cloud&&call.getBoolean("offlineCaptions",false))
                .putExtra("source",call.getString("source","")).putExtra("session",session);
            getContext().startForegroundService(service);
            if(player!=null){
                Intent launch=getContext().getPackageManager().getLaunchIntentForPackage(player.pkg);
                if(launch!=null)getActivity().startActivity(launch);
            }
            pending=null;
            call.resolve();
        }catch(RuntimeException e){
            ScreenNarrator.stopSession(getContext());
            reject(call,"Unable to start screen description.");
        }
    }
}
