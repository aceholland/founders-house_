package org.guideagent.web;

import android.Manifest;
import android.app.*;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.AssetFileDescriptor;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.SurfaceTexture;
import android.graphics.drawable.Icon;
import android.media.MediaPlayer;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Bundle;
import android.util.Rational;
import android.util.TypedValue;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.util.*;
import org.json.JSONArray;
import org.json.JSONObject;

/** Android PiP surface for visible, temporary English captions and isolated ISL
 * examples. The 25-label INCLUDE vocabulary is shared with Riri's sign library. */
public final class CaptionActivity extends Activity implements TextureView.SurfaceTextureListener {
    private static final int PERMISSIONS = 91, SHARING = 92;
    private static final int PAPER = 0xfffff8ea, INK = 0xff211f1f, ROSE = 0xffffb3d3;
    private RiriCaptionPlugin.Player player;
    private Button start;
    private LinearLayout controls;
    private TextView caption, word;
    private TextureView clip;
    private Surface surface;
    private MediaPlayer media;
    private final Map<String, String> vocabulary = new LinkedHashMap<>();
    private final Deque<String> queue = new ArrayDeque<>();
    private Intent approval;
    private boolean started;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT < 29 || !PlaybackCaptionService.attach(this)) { finish(); return; }
        player = RiriCaptionPlugin.Player.named(getIntent().getStringExtra("player"));
        if (player == null || player.uid(this) < 0 || state != null) { stop("Please start a fresh caption session."); return; }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().setStatusBarColor(INK);
        getWindow().setNavigationBarColor(INK);
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(PAPER);
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(dp(22), dp(24), dp(22), dp(24));
        scroll.addView(form);
        form.addView(text("Captions for " + player.title, 30, INK));
        form.addView(text("English speech becomes local captions. Matching words show real Indian Sign Language examples from INCLUDE. Only 25 labels are available. These are isolated signs, not a full translation.", 17, INK));
        form.addView(text("Android asks to record audio and share your screen. Riri uses only permitted media audio from " +
                player.title + ". It never opens a microphone or reads screen images in this mode. No audio or captions are saved.", 17, INK));
        form.addView(text("Choose the same player if Android asks which app to share. Stop from the floating window or notification. Sharing ends after ten minutes, on lock or when you close the window.", 16, INK));
        CheckBox agreed = new CheckBox(this);
        agreed.setTextColor(INK);
        agreed.setTextSize(17);
        agreed.setText(player == RiriCaptionPlugin.Player.INSTAGRAM
                ? "I will play only public reels I may caption. I will stop before opening messages, private media or calls."
                : "I will play only permitted media and stop before opening private content.");
        form.addView(agreed);
        start = button("Open " + player.title + " with captions", ROSE, v -> permissions());
        start.setEnabled(false);
        agreed.setOnCheckedChangeListener((button, checked) -> start.setEnabled(checked));
        form.addView(start);
        form.addView(button("Cancel", Color.WHITE, v -> stop("")));
        setContentView(scroll);
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private TextView text(String value, float sp, int color) {
        TextView t = new TextView(this);
        t.setText(value); t.setTextSize(sp); t.setTextColor(color);
        t.setPadding(dp(6), dp(8), dp(6), dp(8));
        return t;
    }
    private Button button(String title, int color, View.OnClickListener action) {
        Button b = new Button(this);
        b.setText(title); b.setTextColor(INK); b.setBackgroundColor(color); b.setTextSize(17);
        b.setMinHeight(dp(54)); b.setAllCaps(false); b.setOnClickListener(action);
        return b;
    }

    private void permissions() {
        start.setEnabled(false);
        ArrayList<String> required = new ArrayList<>();
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)
            required.add(Manifest.permission.RECORD_AUDIO);
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            required.add(Manifest.permission.POST_NOTIFICATIONS);
        if (required.isEmpty()) requestSharing();
        else requestPermissions(required.toArray(new String[0]), PERMISSIONS);
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == PERMISSIONS && !isFinishing()) requestSharing();
    }

    private void requestSharing() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED ||
                !getSystemService(NotificationManager.class).areNotificationsEnabled()) {
            stop("Audio and notification permissions are needed for playback captions.");
            return;
        }
        try {
            startActivityForResult(getSystemService(MediaProjectionManager.class).createScreenCaptureIntent(), SHARING);
        } catch (RuntimeException e) { stop("Sharing is unavailable on this device."); }
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != SHARING || isFinishing()) return;
        if (result != RESULT_OK || data == null) { stop("Sharing cancelled."); return; }
        approval = data;
    }

    @Override protected void onPostResume() {
        super.onPostResume();
        if (approval == null || isFinishing() || started) return;
        Intent data = approval;
        approval = null;
        if (ScreenNarrator.active() || !PlaybackCaptionService.active()) { stop("Finish your other sharing session first."); return; }
        try {
            loadClips();
            makeViewer();
            startForegroundService(new Intent(this, PlaybackCaptionService.class)
                    .putExtra("player", player.id).putExtra("approval", data));
            started = true;
            openPlayer();
        } catch (Exception e) { stop("Unable to open playback captions."); }
    }

    private void openPlayer() {
        try {
            Intent launch = getPackageManager().getLaunchIntentForPackage(player.pkg);
            if (launch == null || !PlaybackCaptionService.active()) { stop("The selected player is unavailable."); return; }
            RemoteAction stop = new RemoteAction(Icon.createWithResource(this, android.R.drawable.ic_menu_close_clear_cancel),
                    "Stop", "Stop captions", PlaybackCaptionService.stopAction(this));
            PictureInPictureParams params = new PictureInPictureParams.Builder()
                    .setAspectRatio(new Rational(16, 9)).setActions(Collections.singletonList(stop)).build();
            controls.setVisibility(View.GONE);
            if (!enterPictureInPictureMode(params)) { stop("Allow picture-in-picture for Riri in Android Settings."); return; }
            startActivity(launch);
        } catch (RuntimeException e) { stop("Allow picture-in-picture for Riri and check the player."); }
    }

    private void makeViewer() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(INK);
        LinearLayout view = new LinearLayout(this);
        root.addView(view, new LinearLayout.LayoutParams(-1, 0, 1));
        FrameLayout signer = new FrameLayout(this);
        clip = new TextureView(this);
        clip.setSurfaceTextureListener(this);
        signer.addView(clip);
        word = text("ISL", 15, ROSE);
        word.setGravity(Gravity.CENTER);
        word.setBackgroundColor(0x99000000);
        signer.addView(word, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
        view.addView(signer, new LinearLayout.LayoutParams(0, -1, 1));
        caption = text("Loading offline English captions…", 22, Color.WHITE);
        caption.setGravity(Gravity.CENTER_VERTICAL);
        caption.setAutoSizeTextTypeUniformWithConfiguration(10, 30, 1, TypedValue.COMPLEX_UNIT_SP);
        view.addView(caption, new LinearLayout.LayoutParams(0, -1, 1));
        controls = new LinearLayout(this);
        controls.setOrientation(LinearLayout.VERTICAL);
        controls.addView(button("Return to " + player.title, PAPER, v -> openPlayer()));
        controls.addView(button("Stop captions", ROSE, v -> stop("")));
        root.addView(controls);
        setContentView(root);
    }

    @Override public void onPictureInPictureModeChanged(boolean pip, Configuration config) {
        super.onPictureInPictureModeChanged(pip, config);
        if (controls != null) controls.setVisibility(pip ? View.GONE : View.VISIBLE);
    }

    private void loadClips() throws Exception {
        StringBuilder content = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(getAssets().open("public/signs/manifest.json")))) {
            String line;
            while ((line = reader.readLine()) != null) content.append(line);
        }
        JSONArray list = new JSONArray(content.toString());
        for (int i = 0; i < list.length(); i++) {
            JSONObject item = list.getJSONObject(i);
            String file = item.getString("file");
            if (file.matches("[a-z_]+\\.mp4")) vocabulary.putIfAbsent(item.getString("label"), file);
        }
    }

    void caption(String message, boolean complete) {
        if (isFinishing() || caption == null) return;
        caption.setText(CaptionWords.latest(message));
        if (!complete) return;
        queue.addAll(CaptionWords.matches(message, vocabulary));
        while (queue.size() > 3) queue.removeFirst();
        playNext();
    }

    private void playNext() {
        if (isFinishing() || surface == null || media != null || queue.isEmpty()) return;
        String label = queue.removeFirst();
        String file = vocabulary.get(label);
        try (AssetFileDescriptor fd = getAssets().openFd("public/signs/" + file)) {
            media = new MediaPlayer();
            media.setSurface(surface);
            media.setVolume(0, 0);
            media.setDataSource(fd.getFileDescriptor(), fd.getStartOffset(), fd.getLength());
            media.setOnPreparedListener(mp -> {
                if (mp != media || isFinishing()) return;
                fit(mp.getVideoWidth(), mp.getVideoHeight());
                word.setText(label);
                clip.setAlpha(1);
                mp.start();
            });
            media.setOnCompletionListener(mp -> { if (mp == media) { clearPlayer(); playNext(); } });
            media.setOnErrorListener((mp, what, extra) -> { if (mp == media) clearPlayer(); return true; });
            media.prepareAsync();
        } catch (Exception e) { clearPlayer(); word.setText("Clip unavailable"); }
    }

    private void fit(int width, int height) {
        if (clip.getWidth() == 0 || clip.getHeight() == 0 || width <= 0 || height <= 0) return;
        float scale = Math.min(clip.getWidth() / (float) width, clip.getHeight() / (float) height);
        Matrix m = new Matrix();
        m.setScale(scale * width / clip.getWidth(), scale * height / clip.getHeight(),
                clip.getWidth() * .5f, clip.getHeight() * .5f);
        clip.setTransform(m);
    }

    private void clearPlayer() {
        if (media != null) { media.release(); media = null; }
        if (clip != null) { clip.setAlpha(0); word.setText("ISL"); }
    }
    @Override public void onSurfaceTextureAvailable(SurfaceTexture texture, int w, int h) {
        surface = new Surface(texture);
        playNext();
    }
    @Override public void onSurfaceTextureSizeChanged(SurfaceTexture texture, int w, int h) {
        if (media != null) fit(media.getVideoWidth(), media.getVideoHeight());
    }
    @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture texture) {
        clearPlayer();
        if (surface != null) { surface.release(); surface = null; }
        return true;
    }
    @Override public void onSurfaceTextureUpdated(SurfaceTexture texture) {}

    private void stop(String reason) { PlaybackCaptionService.stopSession(reason); }
    @Override protected void onStop() {
        if (started) PlaybackCaptionService.detach(this);
        super.onStop();
    }
    @Override protected void onDestroy() {
        PlaybackCaptionService.detach(this);
        queue.clear();
        clearPlayer();
        if (surface != null) { surface.release(); surface = null; }
        super.onDestroy();
    }
}
