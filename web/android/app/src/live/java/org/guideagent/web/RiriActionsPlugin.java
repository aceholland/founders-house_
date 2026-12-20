package org.guideagent.web;

import android.app.SearchManager;
import android.content.*;
import android.content.pm.ResolveInfo;
import android.media.AudioManager;
import android.net.*;
import android.os.*;
import android.provider.*;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.ActivityCallback;
import androidx.activity.result.ActivityResult;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;
import org.json.JSONArray;
import java.util.*;
import java.util.concurrent.*;

@CapacitorPlugin(name="RiriActions")
public final class RiriActionsPlugin extends Plugin {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Map<String,float[]> cache = new HashMap<>();
    private boolean exporting;

    // Only the redacted report format can reach the Android document picker.
    static byte[] report(String raw) throws Exception {
        if (raw.length()>120000) throw new IllegalArgumentException();
        JSONObject data=new JSONObject(raw);
        JSONArray pins=data.getJSONArray("pins");
        if (!"riri-hazards-v2".equals(data.getString("format")) || data.length()!=2 ||
                pins.length()<1 || pins.length()>500) throw new IllegalArgumentException();
        for(int i=0;i<pins.length();i++){
            JSONObject pin=pins.getJSONObject(i);
            double lat=pin.getDouble("lat"), lon=pin.getDouble("lon");
            if(pin.length()!=4 || !pin.getString("kind").matches("kerb|step|bump|rough|steep|blocked|obstacle") ||
               !pin.getString("day").matches("[0-9]{4}-[0-9]{2}-[0-9]{2}") ||
               !Double.isFinite(lat)||!Double.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)
                throw new IllegalArgumentException();
            pin.put("lat",Math.round(lat*10000)/10000.0);
            pin.put("lon",Math.round(lon*10000)/10000.0);
        }
        return data.toString().getBytes(StandardCharsets.UTF_8);
    }
    @PluginMethod public synchronized void exportReports(PluginCall call) {
        if(exporting){call.reject("Finish the open export first.");return;}
        try {
            report(call.getString("json",""));
            Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/json").putExtra(Intent.EXTRA_TITLE,"riri-reports.json");
            exporting=true;
            startActivityForResult(call,picker,"saveReports");
        } catch(Exception e){ exporting=false;call.reject("Check the preview and export up to 500 reports."); }
    }
    @ActivityCallback private synchronized void saveReports(PluginCall call, ActivityResult result){
        exporting=false;
        if(call==null)return;
        Intent i=result.getData();
        if(result.getResultCode()!=android.app.Activity.RESULT_OK||i==null||i.getData()==null){
            call.resolve(new JSObject().put("saved",false));return;
        }
        Uri uri=i.getData();
        if(!"content".equals(uri.getScheme())){call.reject("Unsupported location.");return;}
        worker.execute(()->{
            try {
                byte[] bytes=report(call.getString("json",""));
                try(OutputStream stream=getContext().getContentResolver().openOutputStream(uri,"wt")){
                    if(stream==null)throw new IllegalStateException();
                    stream.write(bytes);
                }
                call.resolve(new JSObject().put("saved",true));
            }catch(Exception e){call.reject("Could not save reports.");}
        });
    }

    // Fixed destinations only. A shortcut cannot start recording or carry a command.
    @Override public void load() { shortcut(getActivity().getIntent()); }
    @Override protected void handleOnNewIntent(Intent intent) { shortcut(intent); }
    private void shortcut(Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        for (String page : new String[]{"see","talk","assistant","check","updates","library","plans","notebook","checkin","reports","errands"}) {
            if (action.equals("org.guideagent.web.riri53." + page)) {
                JSObject event = new JSObject();
                event.put("page", page);
                notifyListeners("shortcut", event, true);
            }
        }
    }

    @PluginMethod public void status(PluginCall call) {
        Context ctx = getContext();
        BatteryManager battery = ctx.getSystemService(BatteryManager.class);
        ConnectivityManager net = ctx.getSystemService(ConnectivityManager.class);
        AudioManager audio = ctx.getSystemService(AudioManager.class);
        JSObject data = new JSObject();
        try {
            NetworkCapabilities link = net.getNetworkCapabilities(net.getActiveNetwork());
            data.put("battery", battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY));
            data.put("charging", battery.isCharging());
            data.put("network", link == null ? "Offline" :
                    (link.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ? "Wi-Fi" :
                    link.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ? "Mobile data" : "Network")
                    + (link.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) ? " connected" : ", internet unconfirmed"));
            data.put("volume", Math.round(100f * audio.getStreamVolume(AudioManager.STREAM_MUSIC)
                / Math.max(1,audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC))));
            call.resolve(data);
        } catch (RuntimeException e) { call.reject("Device information unavailable."); }
    }

    private List<ResolveInfo> launchers() {
        return getContext().getPackageManager().queryIntentActivities(
            new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0);
    }
    @PluginMethod public void findApps(PluginCall call) {
        String query = LauncherChoices.key(call.getString("query", ""));
        if (query.length() < 2 || query.length() > 60) { call.reject("Give an app name."); return; }
        worker.execute(() -> {
            try {
                LauncherChoices choices = new LauncherChoices(query);
                for (ResolveInfo info : launchers()) {
                    if (info.activityInfo == null || !info.activityInfo.exported) continue;
                    try {
                        CharSequence label = info.loadLabel(getContext().getPackageManager());
                        if (label != null) choices.offer(label.toString(), info.activityInfo.packageName);
                    } catch (RuntimeException ignored) { /* App removed during the lookup. */ }
                }
                JSArray matches = new JSArray();
                for (LauncherChoices.Entry entry : choices.results()) {
                    matches.put(new JSObject().put("name", entry.name).put("pkg", entry.pkg));
                }
                call.resolve(new JSObject().put("apps", matches));
            } catch (RuntimeException e) { call.reject("Could not read the list of installed apps."); }
        });
    }
    // No direct call/send permission. Never accept a generic URI or raw Intent.
    @PluginMethod public void open(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (!getActivity().hasWindowFocus()) { call.reject("Return to Riri and review again."); return; }
            String kind = call.getString("kind", "");
            String text = call.getString("value", "").trim();
            int n = call.getInt("number", -1);
            if (text.length() > 400 || text.matches("(?s).*[\\x00-\\x1f\\x7f].*")) { call.reject("Invalid request."); return; }
            try {
                Intent i;
                switch (kind) {
                    case "app":
                        i = null;
                        for (ResolveInfo item : launchers()) {
                            if (item.activityInfo.exported && item.activityInfo.packageName.equals(text)) {
                                i = getContext().getPackageManager().getLaunchIntentForPackage(text);
                                break;
                            }
                        }
                        if (i == null) throw new IllegalArgumentException();
                        break;
                    case "wifi": i = new Intent(Settings.ACTION_WIFI_SETTINGS); break;
                    case "bluetooth": i = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS); break;
                    case "accessibility": i = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS); break;
                    case "display": i = new Intent(Settings.ACTION_DISPLAY_SETTINGS); break;
                    case "sound": i = new Intent(Settings.ACTION_SOUND_SETTINGS); break;
                    case "permissions": i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null)); break;
                    case "volume":
                        if (n < 0 || n > 100) throw new IllegalArgumentException();
                        AudioManager audio = getContext().getSystemService(AudioManager.class);
                        if (audio.isVolumeFixed()) throw new IllegalStateException();
                        audio.setStreamVolume(AudioManager.STREAM_MUSIC,
                            Math.round(n * audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)/100f), AudioManager.FLAG_SHOW_UI);
                        status(call); return;
                    case "timer":
                        if (n < 1 || n > 86400) throw new IllegalArgumentException();
                        i = new Intent(AlarmClock.ACTION_SET_TIMER).putExtra(AlarmClock.EXTRA_LENGTH,n)
                                .putExtra(AlarmClock.EXTRA_SKIP_UI,false);
                        break;
                    case "alarm":
                        if (n < 0 || n >= 1440) throw new IllegalArgumentException();
                        i = new Intent(AlarmClock.ACTION_SET_ALARM).putExtra(AlarmClock.EXTRA_HOUR,n/60)
                                .putExtra(AlarmClock.EXTRA_MINUTES,n%60).putExtra(AlarmClock.EXTRA_SKIP_UI,false);
                        break;
                    case "calendar":
                        i = new Intent(Intent.ACTION_INSERT,CalendarContract.Events.CONTENT_URI).putExtra(CalendarContract.Events.TITLE,text);
                        if (call.getData().has("starts")) {
                            long start = call.getData().optLong("starts",0), end = call.getData().optLong("ends",0);
                            String place = call.getString("location","").trim();
                            if (start <= System.currentTimeMillis() || end <= start || end-start>86400000L ||
                                place.length()>160 || place.matches("(?s).*[\\x00-\\x1f\\x7f].*")) throw new IllegalArgumentException();
                            i.putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME,start)
                             .putExtra(CalendarContract.EXTRA_EVENT_END_TIME,end)
                             .putExtra(CalendarContract.Events.EVENT_LOCATION,place);
                        }
                        break;
                    case "youtube":
                        i = new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/results").buildUpon()
                                .appendQueryParameter("search_query",text).build());break;
                    case "search":
                        i = new Intent(Intent.ACTION_WEB_SEARCH).putExtra(SearchManager.QUERY,text);break;
                    case "map":
                        i = new Intent(Intent.ACTION_VIEW,Uri.parse("geo:0,0?q="+Uri.encode(text)));break;
                    case "call": case "sms": case "whatsapp":
                        String phone = call.getString("phone", "");
                        if (!phone.matches("\\+?[0-9]{7,15}")) throw new IllegalArgumentException();
                        if (kind.equals("call")) i = new Intent(Intent.ACTION_DIAL,Uri.fromParts("tel",phone,null));
                        else if (kind.equals("sms")) i = new Intent(Intent.ACTION_SENDTO,Uri.fromParts("smsto",phone,null)).putExtra("sms_body",text);
                        else {
                            if (!phone.startsWith("+")) { call.reject("Include a country code starting with + in Trusted contact."); return; }
                            i = new Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/"+phone.substring(1)).buildUpon()
                                .appendQueryParameter("text",text).build()).setPackage("com.whatsapp");
                        }
                        break;
                    default: throw new IllegalArgumentException();
                }
                getActivity().startActivity(i);
                call.resolve();
            } catch (RuntimeException e) { call.reject("Android could not open this action. Check the app and its permissions."); }
        });
    }

    // Similarity only proposes tools from the local catalogue. It cannot invoke a tool.
    @PluginMethod public void score(PluginCall call) {
        String query = call.getString("query", "").trim();
        JSArray options = call.getArray("options");
        boolean catalogue = call.getBoolean("catalogue", false);
        if (query.isEmpty() || query.length() > 512 || options == null || options.length() > 32) {
            call.reject("Unsupported search."); return;
        }
        Context context = getContext().getApplicationContext();
        worker.execute(() -> {
            CountDownLatch ready = new CountDownLatch(1);
            ITextModel[] service = new ITextModel[1];
            ServiceConnection connection = new ServiceConnection() {
                public void onServiceConnected(ComponentName name, IBinder binder) {
                    service[0] = ITextModel.Stub.asInterface(binder); ready.countDown();
                }
                public void onServiceDisconnected(ComponentName name) { ready.countDown(); }
            };
            boolean bound = false;
            try {
                bound = context.bindService(new Intent(context,TextModelService.class),connection,Context.BIND_AUTO_CREATE);
                if (!bound || !ready.await(8,TimeUnit.SECONDS) || service[0] == null) throw new IllegalStateException();
                float[] q = service[0].encode(query);
                JSArray scores = new JSArray();
                for (int j=0; j<options.length(); j++) {
                    String label = options.getString(j);
                    float[] v = catalogue ? cache.get(label) : null;
                    if (v == null) {
                        v = service[0].encode(label);
                        if (catalogue) {
                            if (cache.size() >= 64) cache.clear();
                            cache.put(label,v);
                        }
                    }
                    if (q.length != v.length || q.length == 0) throw new IllegalStateException();
                    double dot=0,a=0,b=0;
                    for(int k=0;k<q.length;k++) { dot+=q[k]*v[k]; a+=q[k]*q[k]; b+=v[k]*v[k]; }
                    if (a<=0 || b<=0) throw new IllegalStateException();
                    scores.put(dot/Math.sqrt(a*b));
                }
                JSObject result = new JSObject();
                result.put("scores",scores); result.put("dimensions",q.length);
                call.resolve(result);
            } catch (Exception e) { call.reject("Offline language model unavailable."); }
            finally { if (bound) context.unbindService(connection); }
        });
    }
    @Override protected void handleOnDestroy() { worker.shutdownNow(); }
}
