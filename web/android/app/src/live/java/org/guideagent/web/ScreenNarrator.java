package org.guideagent.web;

import android.app.*;
import android.content.*;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.*;
import android.speech.tts.TextToSpeech;
import android.util.DisplayMetrics;
import com.google.mediapipe.framework.image.BitmapImageBuilder;
import com.google.mediapipe.framework.image.MPImage;
import com.google.mediapipe.tasks.core.BaseOptions;
import com.google.mediapipe.tasks.vision.objectdetector.ObjectDetector;
import java.io.*;
import java.nio.ByteBuffer;
import java.util.*;

/** Single-use, foreground MediaProjection. No disk, network, screenshot export or OCR. */
public final class ScreenNarrator extends Service {
    private static final String CHANNEL="riri_visual_descriptions";
    private static final int ID=401;
    private static volatile boolean running;
    private final Handler main=new Handler(Looper.getMainLooper());
    private MediaProjection projection;
    private VirtualDisplay display;
    private ImageReader reader;
    private ObjectDetector detector;
    private Handler worker;
    private TextToSpeech tts;
    private boolean ready;
    private volatile boolean ended;
    private long nextFrame;
    private String previous="";
    private ByteBuffer model;
    private final MediaProjection.Callback callback=new MediaProjection.Callback(){
        @Override public void onStop(){stopSelf();}
    };
    private final BroadcastReceiver screenOff=new BroadcastReceiver(){
        @Override public void onReceive(Context c,Intent i){ stopSelf(); }
    };
    static boolean active(){return running;}
    @Override public IBinder onBind(Intent intent){return null;}
    private Notification notice(String info){
        Intent stop=new Intent(this,ScreenNarrator.class).setAction("stop");
        PendingIntent action=PendingIntent.getService(this,ID,stop,PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(this,CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_view).setContentTitle("Riri is describing your screen")
            .setContentText(info).setOngoing(true).setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_SECRET)
            .addAction(new Notification.Action.Builder(null,"Stop sharing",action).build()).build();
    }
    @Override public int onStartCommand(Intent i,int flags,int startId){
        if(i==null||"stop".equals(i.getAction())){stopSelf();return START_NOT_STICKY;}
        if(running)return START_NOT_STICKY;
        try{
            Intent data=i.getParcelableExtra("consent");
            if(data==null){stopSelf();return START_NOT_STICKY;}
            NotificationManager nm=getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel(CHANNEL,"Screen description",NotificationManager.IMPORTANCE_LOW));
            startForeground(ID,notice("Starting local object recognition"));
            running=true;
            registerReceiver(screenOff,new IntentFilter(Intent.ACTION_SCREEN_OFF));
            projection=getSystemService(MediaProjectionManager.class).getMediaProjection(Activity.RESULT_OK,data);
            projection.registerCallback(callback,main);
            if(i.getBooleanExtra("speech",true))tts=new TextToSpeech(this,s->main.post(()->{
                if(!ended && tts!=null && s==TextToSpeech.SUCCESS){
                    // Never request a network-only voice for screen content.
                    Set<android.speech.tts.Voice> voices=tts.getVoices();
                    if(voices==null)return;
                    for(android.speech.tts.Voice v:voices){
                        if(!v.isNetworkConnectionRequired()&&"en".equals(v.getLocale().getLanguage())&&tts.setVoice(v)==TextToSpeech.SUCCESS){ready=true;break;}
                    }
                }
            }));
            HandlerThread t=new HandlerThread("Riri screen detection");
            t.start();worker=new Handler(t.getLooper());
            DisplayMetrics m=getResources().getDisplayMetrics();
            float factor=640f/Math.max(m.widthPixels,m.heightPixels);
            int w=Math.max(1,Math.round(m.widthPixels*factor)),h=Math.max(1,Math.round(m.heightPixels*factor));
            reader=ImageReader.newInstance(w,h,PixelFormat.RGBA_8888,2);
            display=projection.createVirtualDisplay("Riri local description",w,h,m.densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,reader.getSurface(),null,main);
            if(display==null)throw new IllegalStateException();
            reader.setOnImageAvailableListener(this::frame,worker);
            main.postDelayed(this::stopSelf,300000);
        }catch(RuntimeException | LinkageError e){stopSelf();}
        return START_NOT_STICKY;
    }
    private void load() throws IOException{
        try(InputStream in=getAssets().open("public/models/efficientdet_lite0_int8.tflite")){
            ByteArrayOutputStream bytes=new ByteArrayOutputStream();
            byte[] buf=new byte[16384];int n;
            while((n=in.read(buf))!=-1)bytes.write(buf,0,n);
            model=ByteBuffer.allocateDirect(bytes.size()).order(java.nio.ByteOrder.nativeOrder());
            model.put(bytes.toByteArray());
            model.rewind();
        }
        detector=ObjectDetector.createFromOptions(this,ObjectDetector.ObjectDetectorOptions.builder()
            .setBaseOptions(BaseOptions.builder().setModelAssetBuffer(model).build())
            .setScoreThreshold(0.52f).setMaxResults(6).build());
    }
    private void frame(ImageReader source){
        try(Image img=source.acquireLatestImage()){
            if(ended||img==null||SystemClock.elapsedRealtime()<nextFrame)return;
            if(getSystemService(KeyguardManager.class).isKeyguardLocked()){stopSelf();return;}
            nextFrame=SystemClock.elapsedRealtime()+2200;
            if(detector==null)load();
            Image.Plane plane=img.getPlanes()[0];
            int w=img.getWidth(),h=img.getHeight(),stride=plane.getRowStride();
            if(plane.getPixelStride()!=4)return;
            ByteBuffer rgba=plane.getBuffer(),packed=ByteBuffer.allocateDirect(w*h*4);
            for(int y=0;y<h;y++){
                rgba.limit(y*stride+w*4);rgba.position(y*stride);packed.put(rgba);
            }
            packed.rewind();
            Bitmap bmp=Bitmap.createBitmap(w,h,Bitmap.Config.ARGB_8888);bmp.copyPixelsFromBuffer(packed);
            MPImage input=new BitmapImageBuilder(bmp).build();
            Set<String> seen=new LinkedHashSet<>();
            try{
                for(var d:detector.detect(input).detections()){
                    if(d.categories().isEmpty())continue;
                    double pos=d.boundingBox().centerX()/w;
                    seen.add(d.categories().get(0).categoryName()+(pos<.33?" on the left":pos>.67?" on the right":" in the centre"));
                    if(seen.size()==3)break;
                }
            }finally{input.close();bmp.recycle();}
            String message=seen.isEmpty()?"No familiar objects detected":"On screen, "+String.join(", ",seen)+".";
            if(message.equals(previous))return;
            previous=message;
            main.post(()->{
                if(ended)return;
                getSystemService(NotificationManager.class).notify(ID,notice(message));
                if(!seen.isEmpty()&&ready&&tts!=null&&!tts.isSpeaking())tts.speak(message,TextToSpeech.QUEUE_FLUSH,null,"scene");
            });
        }catch(IOException | RuntimeException | LinkageError e){stopSelf();}
    }
    @Override public void onTaskRemoved(Intent root){stopSelf();}
    @Override public void onDestroy(){
        ended=true;running=false;
        try{unregisterReceiver(screenOff);}catch(IllegalArgumentException ignored){}
        main.removeCallbacksAndMessages(null);
        if(display!=null)display.release();
        if(projection!=null){projection.unregisterCallback(callback);projection.stop();}
        if(reader!=null)reader.setOnImageAvailableListener(null,null);
        if(worker!=null)worker.post(()->{
            if(reader!=null)reader.close();
            if(detector!=null)detector.close();
            worker.getLooper().quitSafely();
        });
        if(tts!=null){tts.stop();tts.shutdown();}
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
