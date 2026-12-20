package org.guideagent.web;

import android.app.*;
import android.content.*;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.AudioManager;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.*;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.DisplayMetrics;
import com.google.mediapipe.framework.image.BitmapImageBuilder;
import com.google.mediapipe.framework.image.MPImage;
import com.google.mediapipe.tasks.core.BaseOptions;
import com.google.mediapipe.tasks.vision.objectdetector.ObjectDetector;
import java.io.*;
import java.nio.ByteBuffer;
import java.util.*;

/** One consent, one projection. Pixels never leave the worker. Only the chosen player's
 * eligible audio may reach a relay, and only when the user explicitly enables it. */
public final class ScreenNarrator extends Service {
    private static final String CHANNEL="riri_visual_descriptions";
    private static final int ID=401;
    private static long generation;
    private static boolean pending;
    private static ScreenNarrator instance;
    private static String endpoint="", code="", detail="", caption="", scene="", voice="";
    private final Handler main=new Handler(Looper.getMainLooper());
    private MediaProjection projection;
    private VirtualDisplay display;
    private ImageReader reader;
    private ObjectDetector detector;
    private ScreenActionVision vision;
    private Handler worker;
    private TextToSpeech tts;
    private ReelAudio audio;
    private DialogueGaps gaps;
    private boolean ready,hindi,playback,manual,awaitingAudio;
    private volatile boolean ended,hidden;
    private long nextFrame,nextNotice,lastCaption,started;
    private boolean said;
    private long utterance;
    private String lastNotice;
    private ByteBuffer model,packed;
    private final int[] signature=new int[96];
    private boolean hasSignature;

    static boolean active(){return pending||instance!=null;}
    static String detail(){return detail;}
    static String caption(){return caption;}
    static String scene(){return scene;}
    static String voice(){return voice;}
    // Called only on the main thread. Never put a session secret into an Intent.
    static long prepare(String url,String token){
        endpoint=url; code=token; pending=true;
        detail="Waiting for the selected app.";caption=scene=voice="";
        long id=++generation;
        new Handler(Looper.getMainLooper()).postDelayed(()->{
            if(id==generation && pending){
                pending=false; endpoint=code="";detail="Sharing did not start. Please try again.";
            }
        },12000);
        return id;
    }
    static void stopSession(Context context){
        pending=false;endpoint=code="";++generation;
        if(instance!=null)instance.end("Sharing stopped.");
        else context.stopService(new Intent(context,ScreenNarrator.class));
    }
    private void end(String reason){
        if(ended)return;
        ended=true;
        detail=reason;caption=scene=voice="";
        if(audio!=null)audio.close();
        if(tts!=null)tts.stop();
        stopSelf();
    }
    private final MediaProjection.Callback callback=new MediaProjection.Callback(){
        @Override public void onStop(){end("Android ended sharing.");}
        @Override public void onCapturedContentVisibilityChanged(boolean visible){
            hidden=!visible;
            if(hidden && !ended){
                if(gaps!=null)gaps.cut();
                if(tts!=null)tts.stop();
                scene="";
            }
        }
    };
    private final BroadcastReceiver screenOff=new BroadcastReceiver(){
        @Override public void onReceive(Context c,Intent i){end("Sharing ended when the phone locked.");}
    };
    static long now(){return SystemClock.elapsedRealtime();}
    @Override public IBinder onBind(Intent intent){return null;}
    private PendingIntent action(String name,int request){
        return PendingIntent.getService(this,request,new Intent(this,ScreenNarrator.class).setAction(name)
                .putExtra("session",generation),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
    }
    private Notification notice(){
        String text=scene.isEmpty()?detail:scene;
        String extra=caption.isEmpty()?"":"\n"+caption;
        return new Notification.Builder(this,CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_view).setContentTitle(playback?"Riri · Video description":"Riri · Visual only")
            .setContentText(text).setStyle(new Notification.BigTextStyle().bigText(
                text+extra+(scene.isEmpty()?"":"\n"+detail)+(voice.isEmpty()?"":"\n"+voice)))
            .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
            .setVisibility(Notification.VISIBILITY_SECRET)
            .addAction(new Notification.Action.Builder(null,"Stop sharing",action("stop",ID)).build())
            .addAction(new Notification.Action.Builder(null,"Describe now",action("describe",ID+100)).build()).build();
    }
    private void refresh(){
        if(ended||now()<nextNotice)return;
        String content=scene+"\n"+caption+"\n"+detail+"\n"+voice;
        if(content.equals(lastNotice))return;
        lastNotice=content;
        nextNotice=now()+700;
        try{getSystemService(NotificationManager.class).notify(ID,notice());}
        catch(RuntimeException denied){end("Sharing stopped. Check notification access.");}
    }
    private void speak(boolean explicit){
        if(!ready||ended||hidden||tts==null||(!explicit&&(said||tts.isSpeaking())))return;
        String line=gaps.take(now(),explicit);
        if(line.isEmpty())return;
        manual=explicit;
        tts.setSpeechRate(gaps.brief()?1.25f:1f);
        said=tts.speak(line,TextToSpeech.QUEUE_FLUSH,null,Long.toString(++utterance))==TextToSpeech.SUCCESS;
        if(!said)voice="Speech unavailable. Check the offline voice.";
    }
    private void interrupt(){
        if(!manual&&said&&tts!=null){
            tts.stop();said=false;gaps.interrupted(now());
        }
    }
    private final Runnable monitor=new Runnable(){
        @Override public void run(){
            if(ended)return;
            long at=now();
            if(at-started>=300000){end("Five-minute session ended.");return;}
            if(getSystemService(KeyguardManager.class).isKeyguardLocked()){
                end("Phone locked.");return;
            }
            AudioManager am=getSystemService(AudioManager.class);
            if(am!=null&&(am.getMode()==AudioManager.MODE_IN_CALL||am.getMode()==AudioManager.MODE_IN_COMMUNICATION)){
                end("Sharing ended for a call.");return;
            }
            if(gaps.blocked(at))interrupt();
            if(at-lastCaption>5000)caption="";
            if(awaitingAudio&&at-started>8500){
                detail="No permitted player audio yet. Try Describe now or restart in visual only.";
                awaitingAudio=false;
            }
            scene=gaps.current(at);
            speak(false);
            refresh();
            main.postDelayed(this,80);
        }
    };
    private final ReelAudio.Listener listener=new ReelAudio.Listener(){
        @Override public void voice(boolean active){
            long at=now();
            main.post(()->{
                if(ended)return;
                awaitingAudio=false;gaps.audio(active,at);
                if(active)interrupt();
            });
        }
        @Override public void status(String line){main.post(()->{if(!ended)detail=line;});}
        @Override public void transcript(String line,boolean complete){
            main.post(()->{
                if(ended)return;
                lastCaption=now();
                caption=line+(complete?"":" …");
            });
        }
    };
    private void initVoice(){
        voice="Starting offline voice…";
        tts=new TextToSpeech(this,s->main.post(()->{
            if(ended||tts==null)return;
            String language=hindi?"hi":"en";
            try{
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener(){
                    @Override public void onStart(String id){}
                    @Override public void onDone(String id){finished(id,false);}
                    @Override public void onStop(String id,boolean interrupted){finished(id,false);}
                    @Override public void onError(String id){finished(id,true);}
                    private void finished(String id,boolean error){
                        main.post(()->{
                            if(ended||!Long.toString(utterance).equals(id))return;
                            said=false;
                            if(error)voice="Speech unavailable. Check your offline voice.";
                        });
                    }
                });
                Set<android.speech.tts.Voice> voices=s==TextToSpeech.SUCCESS?tts.getVoices():null;
                if(voices!=null)for(android.speech.tts.Voice v:voices){
                    if(!v.isNetworkConnectionRequired()&&language.equals(v.getLocale().getLanguage())
                            &&tts.setVoice(v)==TextToSpeech.SUCCESS){
                        ready=true;voice="";return;
                    }
                }
            }catch(RuntimeException ignored){}
            voice="Install an offline "+(hindi?"Hindi":"English")+" voice for spoken descriptions.";
        }));
    }
    @Override public int onStartCommand(Intent i,int flags,int startId){
        if(i==null){stopSelf();return START_NOT_STICKY;}
        if(i.getLongExtra("session",-1)!=generation){if(instance==null)stopSelf();return START_NOT_STICKY;}
        if("stop".equals(i.getAction())){end("Sharing stopped.");return START_NOT_STICKY;}
        if("describe".equals(i.getAction())){
            if(instance==this&&gaps!=null)speak(true);else stopSelf();
            return START_NOT_STICKY;
        }
        if(instance!=null)return START_NOT_STICKY;
        if(!pending){stopSelf();return START_NOT_STICKY;}
        instance=this;pending=false;started=now();
        try{
            Intent data=i.getParcelableExtra("consent");
            if(data==null)throw new IllegalStateException();
            String playerId=i.getStringExtra("source");
            playback=playerId!=null&&!playerId.isEmpty();
            hindi=i.getBooleanExtra("hindi",false);
            gaps=new DialogueGaps(playback);
            NotificationManager nm=getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel(CHANNEL,"Screen description",NotificationManager.IMPORTANCE_LOW));
            if(!nm.areNotificationsEnabled()||nm.getNotificationChannel(CHANNEL).getImportance()==NotificationManager.IMPORTANCE_NONE)
                throw new IllegalStateException();
            startForeground(ID,notice());
            registerReceiver(screenOff,new IntentFilter(Intent.ACTION_SCREEN_OFF));
            projection=getSystemService(MediaProjectionManager.class).getMediaProjection(Activity.RESULT_OK,data);
            projection.registerCallback(callback,main);
            if(i.getBooleanExtra("speech",true))initVoice();else voice="Spoken descriptions turned off.";
            HandlerThread t=new HandlerThread("Riri screen detection");
            t.start();worker=new Handler(t.getLooper());
            DisplayMetrics m=getResources().getDisplayMetrics();
            float factor=640f/Math.max(m.widthPixels,m.heightPixels);
            int w=Math.max(1,Math.round(m.widthPixels*factor)),h=Math.max(1,Math.round(m.heightPixels*factor));
            reader=ImageReader.newInstance(w,h,PixelFormat.RGBA_8888,3);
            display=projection.createVirtualDisplay("Riri local description",w,h,m.densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,reader.getSurface(),null,main);
            if(display==null)throw new IllegalStateException();
            reader.setOnImageAvailableListener(this::frame,worker);
            if(playback){
                RiriCaptionPlugin.Player player=RiriCaptionPlugin.Player.named(playerId);
                int uid=player==null?-1:player.uid(this);
                if(uid<0||Build.VERSION.SDK_INT<29)throw new IllegalStateException();
                awaitingAudio=true;
                audio=new ReelAudio(projection,endpoint,code,listener,uid,getApplicationContext(),
                        i.getBooleanExtra("offlineCaptions",false),hindi);
                audio.start();
            }else detail="Visual only. Dialogue cannot be detected.";
            main.post(monitor);
        }catch(RuntimeException | LinkageError e){end("Unable to start. Check Android sharing and notification permissions.");}
        finally{endpoint=code="";}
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
    private int transition(Bitmap bitmap){
        // Sample a small luminance grid. Discard the previous shot on blank frames or a hard cut.
        int diff=0,bright=0;
        for(int k=0;k<signature.length;k++){
            int rgb=bitmap.getPixel((k%8*2+1)*bitmap.getWidth()/16,(k/8*2+1)*bitmap.getHeight()/24);
            int value=((rgb>>16&255)+2*(rgb>>8&255)+(rgb&255))/4;
            diff+=Math.abs(signature[k]-value);
            signature[k]=value;
            if(value>15)bright++;
        }
        boolean cut=hasSignature&&diff>signature.length*54;
        hasSignature=bright>1;
        return !hasSignature?-1:cut?1:0;
    }
    private void frame(ImageReader source){
        try(Image img=source.acquireLatestImage()){
            long at=now();
            if(ended||hidden||img==null||at<nextFrame)return;
            nextFrame=at+165;
            if(detector==null){load();vision=new ScreenActionVision(this);}
            if(ended)return;
            Image.Plane plane=img.getPlanes()[0];
            int w=img.getWidth(),h=img.getHeight(),stride=plane.getRowStride();
            if(plane.getPixelStride()!=4)return;
            ByteBuffer rgba=plane.getBuffer();
            if(packed==null||packed.capacity()!=w*h*4)packed=ByteBuffer.allocateDirect(w*h*4);
            packed.clear();
            for(int y=0;y<h;y++){
                rgba.limit(y*stride+w*4);rgba.position(y*stride);packed.put(rgba);
            }
            packed.rewind();
            Bitmap bmp=Bitmap.createBitmap(w,h,Bitmap.Config.ARGB_8888);
            bmp.copyPixelsFromBuffer(packed);
            int change=transition(bmp);
            if(change!=0){
                vision.reset();
                main.post(()->{
                    if(ended)return;
                    gaps.cut();scene="";interrupt();
                });
            }
            if(change<0){bmp.recycle();return;}
            MPImage input=new BitmapImageBuilder(bmp).build();
            String description;
            try{
                description=vision.describe(input,detector.detect(input).detections(),at,hindi);
            }finally{input.close();}
            main.post(()->{
                if(!ended&&!hidden)gaps.scene(description,at);
            });
        }catch(IOException | RuntimeException | LinkageError e){
            main.post(()->end("Screen recognition stopped. Start a new session to try again."));
        }
    }
    @Override public void onTaskRemoved(Intent root){end("Sharing ended.");}
    @Override public void onDestroy(){
        ended=true;
        if(instance==this){instance=null;caption=scene=voice="";}
        try{unregisterReceiver(screenOff);}catch(IllegalArgumentException ignored){}
        main.removeCallbacksAndMessages(null);
        if(audio!=null)audio.close();
        if(display!=null)display.release();
        if(projection!=null){projection.unregisterCallback(callback);projection.stop();}
        if(reader!=null)reader.setOnImageAvailableListener(null,null);
        if(worker!=null)worker.post(()->{
            if(reader!=null)reader.close();
            if(vision!=null)vision.close();
            if(detector!=null)detector.close();
            packed=model=null;
            worker.getLooper().quitSafely();
        });
        if(tts!=null){tts.stop();tts.shutdown();}
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
