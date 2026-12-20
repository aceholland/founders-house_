/*
 * Adapted from Guide HeadCamera and Project Gameface Android (Apache-2.0).
 * Copyright 2024 Google LLC.
 * Changes: Camera2 Java pipeline for Riri, single-person gate, no image output.
 */
package org.guideagent.web;

import android.annotation.SuppressLint;
import android.graphics.Bitmap;
import android.graphics.ImageFormat;
import android.graphics.Matrix;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.media.Image;
import android.media.ImageReader;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.util.Size;
import android.view.WindowManager;
import com.google.mediapipe.framework.image.BitmapImageBuilder;
import com.google.mediapipe.framework.image.MPImage;
import com.google.mediapipe.tasks.components.containers.Category;
import com.google.mediapipe.tasks.components.containers.NormalizedLandmark;
import com.google.mediapipe.tasks.core.BaseOptions;
import com.google.mediapipe.tasks.vision.core.RunningMode;
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarker;
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarkerResult;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.util.Collections;
import java.util.List;

final class HeadCamera {
    private final HeadTrackingService owner;
    private final HandlerThread thread = new HandlerThread("RiriFrontCamera");
    private final Handler worker;
    private volatile boolean stopped;
    private FaceLandmarker model;
    private CameraDevice device;
    private CameraCaptureSession session;
    private ImageReader reader;
    private long lastFrame;

    HeadCamera(HeadTrackingService owner) {
        this.owner = owner;
        thread.start();
        worker = new Handler(thread.getLooper());
    }

    @SuppressLint("MissingPermission") // permission checked again by the foreground service
    void start() {
        worker.post(() -> {
            try {
                if (stopped) return;
                // Capacitor bundles may compress .task assets. A direct buffer
                // also works when the asset is not file-descriptor mappable.
                ByteBuffer buffer;
                try (InputStream input = owner.getAssets().open("public/models/face_landmarker.task")) {
                    buffer = ByteBuffer.allocateDirect(input.available());
                    byte[] part = new byte[16 * 1024];
                    int n;
                    while ((n = input.read(part)) != -1) buffer.put(part, 0, n);
                    buffer.flip();
                }
                model = FaceLandmarker.createFromOptions(owner, FaceLandmarker.FaceLandmarkerOptions.builder()
                        .setBaseOptions(BaseOptions.builder().setModelAssetBuffer(buffer).build())
                        .setRunningMode(RunningMode.VIDEO)
                        .setMinFaceDetectionConfidence(.6f).setMinFacePresenceConfidence(.6f)
                        .setMinTrackingConfidence(.6f).setNumFaces(2)
                        .setOutputFaceBlendshapes(true).build());
                if (stopped) return;
                CameraManager manager = owner.getSystemService(CameraManager.class);
                for (String id : manager.getCameraIdList()) {
                    CameraCharacteristics info = manager.getCameraCharacteristics(id);
                    if (!Integer.valueOf(CameraCharacteristics.LENS_FACING_FRONT).equals(info.get(CameraCharacteristics.LENS_FACING))) continue;
                    int rotation = info.get(CameraCharacteristics.SENSOR_ORIENTATION);
                    Size[] sizes = info.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
                            .getOutputSizes(ImageFormat.YUV_420_888);
                    Size size = null;
                    int best = Integer.MAX_VALUE;
                    for (Size item : sizes) {
                        int d = Math.abs(item.getWidth() - 320) + Math.abs(item.getHeight() - 240);
                        if (d < best) { size = item; best = d; }
                    }
                    if (size == null) continue;
                    reader = ImageReader.newInstance(size.getWidth(), size.getHeight(), ImageFormat.YUV_420_888, 2);
                    reader.setOnImageAvailableListener(src -> analyze(src, rotation), worker);
                    if (stopped) return;
                    manager.openCamera(id, new CameraDevice.StateCallback() {
                        @Override public void onOpened(CameraDevice camera) {
                            if (stopped) { camera.close(); return; }
                            device = camera;
                            configure(camera);
                        }
                        @Override public void onDisconnected(CameraDevice camera) {
                            camera.close();
                            fail("Front camera disconnected.");
                        }
                        @Override public void onError(CameraDevice camera, int code) {
                            camera.close();
                            fail("Front camera unavailable. Close other camera apps and try again.");
                        }
                    }, worker);
                    return;
                }
                fail("A supported front camera is required.");
            } catch (Exception | LinkageError e) { fail("The offline head tracker could not start."); }
        });
    }

    private void configure(CameraDevice camera) {
        try {
            camera.createCaptureSession(Collections.singletonList(reader.getSurface()), new CameraCaptureSession.StateCallback() {
                @Override public void onConfigured(CameraCaptureSession value) {
                    if (stopped) { value.close(); return; }
                    session = value;
                    try {
                        CaptureRequest.Builder request = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
                        request.addTarget(reader.getSurface());
                        session.setRepeatingRequest(request.build(), null, worker);
                    } catch (Exception e) { fail("Could not read the front camera."); }
                }
                @Override public void onConfigureFailed(CameraCaptureSession value) {
                    value.close();
                    fail("Front camera configuration failed.");
                }
            }, worker);
        } catch (Exception e) { fail("Could not configure the front camera."); }
    }

    private void analyze(ImageReader source, int rotation) {
        if (stopped) return;
        try (Image image = source.acquireLatestImage()) {
            long now = SystemClock.uptimeMillis();
            if (image == null || now - lastFrame < 85) return;
            lastFrame = now;
            int display = owner.getSystemService(WindowManager.class).getDefaultDisplay().getRotation();
            Bitmap bitmap = upright(image, (rotation + display * 90) % 360);
            MPImage input = new BitmapImageBuilder(bitmap).build();
            FaceLandmarkerResult result;
            try { result = model.detectForVideo(input, now); }
            finally { input.close(); bitmap.recycle(); }
            if (stopped) return;
            if (result.faceLandmarks().size() != 1 || result.faceLandmarks().get(0).size() <= 8 ||
                    !result.faceBlendshapes().isPresent() || result.faceBlendshapes().get().size() != 1) {
                owner.sample(Float.NaN, Float.NaN, 0, now);
                return;
            }
            NormalizedLandmark head = result.faceLandmarks().get(0).get(8);
            List<Category> shapes = result.faceBlendshapes().get().get(0);
            float smile = 0;
            for (Category item : shapes) {
                if ("mouthSmileLeft".equals(item.categoryName()) || "mouthSmileRight".equals(item.categoryName()))
                    smile += item.score() / 2;
            }
            owner.sample(head.x(), head.y(), smile, now);
        } catch (Exception | LinkageError e) { fail("Head tracking interrupted."); }
    }

    private static int clip(int value) { return Math.min(255, Math.max(0, value >> 8)); }

    /** Android YUV planes can differ in stride, alignment and pixel spacing. */
    private static Bitmap upright(Image image, int rotation) {
        Image.Plane[] p = image.getPlanes();
        ByteBuffer y = p[0].getBuffer(), u = p[1].getBuffer(), v = p[2].getBuffer();
        int ys = p[0].getRowStride(), us = p[1].getRowStride(), vs = p[2].getRowStride();
        int yp = p[0].getPixelStride(), up = p[1].getPixelStride(), vp = p[2].getPixelStride();
        int w = image.getWidth(), h = image.getHeight();
        int step = Math.max(1, Math.max(w, h) / 320);
        int outW = w / step, outH = h / step;
        int[] pixels = new int[outW * outH];
        for (int j = 0; j < outH; j++) {
            int row = j * step;
            for (int i = 0; i < outW; i++) {
                int col = i * step;
                int l = 298 * Math.max(0, (y.get(y.position() + row * ys + col * yp) & 255) - 16);
                int a = (u.get(u.position() + row / 2 * us + col / 2 * up) & 255) - 128;
                int b = (v.get(v.position() + row / 2 * vs + col / 2 * vp) & 255) - 128;
                pixels[j * outW + i] = 0xff000000 | (clip(l + 409 * b + 128) << 16)
                        | (clip(l - 100 * a - 208 * b + 128) << 8) | clip(l + 516 * a + 128);
            }
        }
        Bitmap raw = Bitmap.createBitmap(pixels, outW, outH, Bitmap.Config.ARGB_8888);
        if (rotation == 0) return raw;
        Matrix matrix = new Matrix();
        matrix.postRotate(rotation);
        Bitmap result = Bitmap.createBitmap(raw, 0, 0, outW, outH, matrix, false);
        if (result != raw) raw.recycle();
        return result;
    }

    private void fail(String message) { if (!stopped) owner.fail(message); }

    void close() {
        stopped = true;
        worker.postAtFrontOfQueue(() -> {
            try { if (session != null) session.close(); } catch (RuntimeException ignored) {}
            try { if (device != null) device.close(); } catch (RuntimeException ignored) {}
            try { if (reader != null) reader.close(); } catch (RuntimeException ignored) {}
            try { if (model != null) model.close(); } catch (RuntimeException ignored) {}
            thread.quitSafely();
        });
    }
}
