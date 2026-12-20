package org.guideagent.web;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.RectF;

import com.google.mediapipe.framework.image.BitmapImageBuilder;
import com.google.mediapipe.framework.image.MPImage;
import com.google.mediapipe.tasks.components.containers.Detection;
import com.google.mediapipe.tasks.components.containers.NormalizedLandmark;
import com.google.mediapipe.tasks.core.BaseOptions;
import com.google.mediapipe.tasks.vision.core.RunningMode;
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;
import java.util.List;

/** Owned and closed by the single screen-analysis worker. Only numerical evidence survives a frame. */
final class ScreenActionVision implements AutoCloseable {
    private final Context context;
    private final MotionClues history = new MotionClues();
    private PoseLandmarker tracker;
    private ByteBuffer model;
    private boolean noPose;
    private long lastVideoMs = -1;

    ScreenActionVision(Context context) {
        this.context = context.getApplicationContext();
    }

    private void load() throws IOException {
        try (InputStream in = context.getAssets().open("public/models/pose_landmarker_lite.task")) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] buffer = new byte[16384];
            int count;
            while ((count = in.read(buffer)) != -1) bytes.write(buffer, 0, count);
            model = ByteBuffer.allocateDirect(bytes.size()).order(ByteOrder.nativeOrder());
            model.put(bytes.toByteArray());
            model.rewind();
        }
        tracker = PoseLandmarker.createFromOptions(context, PoseLandmarker.PoseLandmarkerOptions.builder()
                .setBaseOptions(BaseOptions.builder().setModelAssetBuffer(model).build())
                .setRunningMode(RunningMode.VIDEO)
                .setNumPoses(1)
                .setMinPoseDetectionConfidence(.55f)
                .setMinPosePresenceConfidence(.55f)
                .setMinTrackingConfidence(.55f)
                .setOutputSegmentationMasks(false).build());
    }

    private MotionClues.Pose pose(MPImage image, RectF box, long ms) {
        if (noPose || ms <= lastVideoMs || box.height() < image.getHeight() * .18f) return null;
        try {
            if (tracker == null) load();
            lastVideoMs = ms;
            List<List<NormalizedLandmark>> bodies = tracker.detectForVideo(image, ms).landmarks();
            if (bodies.isEmpty() || bodies.get(0).size() < 29) return null;
            List<NormalizedLandmark> body = bodies.get(0);
            float[] y = new float[29];
            Arrays.fill(y, Float.NaN);
            for (int i = 11; i < y.length; i++) {
                NormalizedLandmark p = body.get(i);
                if (p.visibility().orElse(0f) < .5f || p.presence().orElse(1f) < .5f) continue;
                if (p.x() >= 0 && p.x() <= 1 && p.y() >= 0 && p.y() <= 1) y[i] = p.y();
            }
            // Reject stale tracking on a different figure when a new shot starts.
            float x = (body.get(11).x() + body.get(12).x()) * .5f * image.getWidth();
            float shoulder = (y[11] + y[12]) * .5f * image.getHeight();
            if (!box.contains(x, shoulder)) return null;
            return MotionClues.Pose.from(y);
        } catch (IOException | RuntimeException | LinkageError error) {
            // Object descriptions remain available on devices unable to run the second model.
            stopPose();
            noPose = true;
            return null;
        }
    }

    String describe(Bitmap bitmap, List<Detection> detections, long ms) {
        return describe(bitmap, detections, ms, false);
    }

    String describe(Bitmap bitmap, List<Detection> detections, long ms, boolean hindi) {
        // BitmapImageBuilder assumes ownership of its bitmap. Preserve the caller's input.
        MPImage image = new BitmapImageBuilder(bitmap.copy(Bitmap.Config.ARGB_8888, false)).build();
        try { return describe(image, detections, ms, hindi); }
        finally { image.close(); }
    }

    // The capture worker already owns this image and closes it after both models finish.
    String describe(MPImage image, List<Detection> detections, long ms, boolean hindi) {
        float width = image.getWidth(), height = image.getHeight();
        int people = 0;
        String label = "";
        RectF box = null;
        float best = 0;
        for (Detection detection : detections) {
            if (detection.categories().isEmpty()) continue;
            var category = detection.categories().get(0);
            String name = category.categoryName();
            RectF bounds = detection.boundingBox();
            float area = bounds.width() * bounds.height() / (width * height);
            if (name == null || name.isEmpty() || bounds.isEmpty() || area < .007f
                    || category.score() < .52f) continue;
            boolean person = "person".equals(name);
            if (person) people++;
            float score = category.score() * (float) Math.sqrt(area) * (person ? 1.55f : 1f);
            if (score > best) {
                best = score;
                label = name;
                box = bounds;
            }
        }
        if (box == null) return "";
        if (people > 1 && "person".equals(label)) {
            reset();
            if (hindi) return people == 2 ? "दो लोग दिखाई दे रहे हैं।" : "कई लोग दिखाई दे रहे हैं।";
            return people == 2 ? "Two people are visible." : "Several people are visible.";
        }
        MotionClues.Pose body = "person".equals(label) ? pose(image, box, ms) : null;
        MotionClues.Action action = history.observe(ms, label, box.centerX() / width,
                box.centerY() / height, box.height() / height, body);
        switch (action) {
            case RUNNING: return hindi ? "एक व्यक्ति दौड़ रहा है।" : "Someone is running.";
            case WALKING: return hindi ? "एक व्यक्ति चल रहा है।" : "Someone is walking.";
            case RAISED_HAND: return hindi ? "एक व्यक्ति का हाथ उठा है।" : "Someone has a hand raised.";
            default: return position(label, action, history.side(), hindi);
        }
    }

    private static String position(String label, MotionClues.Action action, int side, boolean hindi) {
        boolean left = action == MotionClues.Action.LEFT;
        boolean right = action == MotionClues.Action.RIGHT;
        if (hindi) {
            String name = hindiLabel(label);
            if (left || right) {
                String direction = left ? " बाईं ओर " : " दाईं ओर ";
                if ("person".equals(label)) return name + direction + "जा रहा है।";
                return "स्क्रीन पर " + name + " की हलचल" + direction + "है।";
            }
            return (side < 0 ? "बाईं ओर " : side > 0 ? "दाईं ओर " : "बीच में ") + name + " है।";
        }
        boolean pair = "skis".equals(label) || "scissors".equals(label);
        String subject = pair ? "A pair of " + label
                : ("aeiou".indexOf(label.charAt(0)) >= 0 ? "An " : "A ") + label;
        if (left || right) return subject + " moves " + (left ? "left" : "right") + " on screen.";
        return subject + (side < 0 ? " on the left." : side > 0 ? " on the right." : " in the centre.");
    }

    private static String hindiLabel(String label) {
        switch (label) {
            case "person": return "एक व्यक्ति";
            case "bicycle": return "साइकिल";
            case "car": return "कार";
            case "motorcycle": return "मोटरसाइकिल";
            case "airplane": return "हवाई जहाज़";
            case "bus": return "बस";
            case "train": return "ट्रेन";
            case "truck": return "ट्रक";
            case "boat": return "नाव";
            case "bird": return "पक्षी";
            case "cat": return "बिल्ली";
            case "dog": return "कुत्ता";
            case "horse": return "घोड़ा";
            case "cow": return "गाय";
            case "chair": return "कुर्सी";
            case "cell phone": return "फ़ोन";
            case "bottle": return "बोतल";
            case "book": return "किताब";
            case "sports ball": return "गेंद";
            default: return label;
        }
    }

    void reset() { history.reset(); }

    private void stopPose() {
        if (tracker != null) {
            try { tracker.close(); } catch (RuntimeException | LinkageError ignored) { }
            tracker = null;
        }
        model = null;
    }

    @Override public void close() {
        reset();
        stopPose();
        noPose = true;
    }
}
