package org.guideagent.web;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.Intent;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.*;

@CapacitorPlugin(name="RiriScreen",permissions={@Permission(alias="notice",strings={Manifest.permission.POST_NOTIFICATIONS})})
public class RiriScreenPlugin extends Plugin {
    @PluginMethod public void status(PluginCall call){
        JSObject o=new JSObject();o.put("active",ScreenNarrator.active());call.resolve(o);
    }
    @PluginMethod public void stop(PluginCall call){
        getContext().stopService(new Intent(getContext(),ScreenNarrator.class));call.resolve();
    }
    @PluginMethod public void start(PluginCall call){
        if(Build.VERSION.SDK_INT>=33 && getPermissionState("notice")!=PermissionState.GRANTED){
            requestPermissionForAlias("notice",call,"permission");return;
        }
        permission(call);
    }
    @PermissionCallback private void permission(PluginCall call){
        if(PlaybackCaptionService.active()||ScreenNarrator.active()||!getContext().getSystemService(NotificationManager.class).areNotificationsEnabled()){
            call.reject("Notification controls unavailable");return;
        }
        if(Boolean.TRUE.equals(call.getBoolean("instagram"))&&
            getContext().getPackageManager().getLaunchIntentForPackage("com.instagram.android")==null){
            call.reject("Instagram is not installed");return;
        }
        try{
            MediaProjectionManager pm=getContext().getSystemService(MediaProjectionManager.class);
            startActivityForResult(call,pm.createScreenCaptureIntent(),"consent");
        }catch(RuntimeException e){call.reject("Screen capture unavailable");}
    }
    @ActivityCallback private void consent(PluginCall call,ActivityResult result){
        if(call==null)return;
        if(result.getResultCode()!=Activity.RESULT_OK || result.getData()==null){call.reject("Cancelled");return;}
        try{
            Intent service=new Intent(getContext(),ScreenNarrator.class)
                .putExtra("consent",result.getData()).putExtra("speech",call.getBoolean("speech",true));
            getContext().startForegroundService(service);
            if(Boolean.TRUE.equals(call.getBoolean("instagram"))){
                Intent app=getContext().getPackageManager().getLaunchIntentForPackage("com.instagram.android");
                if(app!=null)getActivity().startActivity(app);
            }
            call.resolve();
        }catch(RuntimeException e){
            getContext().stopService(new Intent(getContext(),ScreenNarrator.class));
            call.reject("Unable to start");
        }
    }
}
