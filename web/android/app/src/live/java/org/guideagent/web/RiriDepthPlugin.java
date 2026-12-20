/*
 * Adapted from Guide GuidelineDepthModel.kt and GuidelineDepthWorker.kt.
 * Project Guideline's MobileNetV2/U-Net, Copyright 2023 Google LLC,
 * Apache-2.0. Web camera supplies the same centre crop and UINT8 RGB input.
 * No ARCore landmarks in this pipeline, so predictions stay in inverse-depth
 * model units. The plugin neither acquires a camera nor stores any frames.
 */
package org.guideagent.web;

import android.os.SystemClock;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;
import org.tensorflow.lite.DataType;
import org.tensorflow.lite.Interpreter;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import static org.guideagent.web.GuidelineDepthGrid.*;

@CapacitorPlugin(name = "RiriDepth")
public final class RiriDepthPlugin extends Plugin {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy = new AtomicBoolean();
    private final AtomicInteger generation = new AtomicInteger();
    private final Object lock = new Object();
    private volatile Interpreter engine;
    private final ByteBuffer input = ByteBuffer.allocateDirect(RGB_BYTES).order(ByteOrder.nativeOrder());
    private final ByteBuffer output = ByteBuffer.allocateDirect(EDGE * EDGE * 4).order(ByteOrder.nativeOrder());

    private Interpreter open() throws Exception {
        ByteBuffer model;
        try (InputStream file = getContext().getAssets().open("guideline_depth.tflite")) {
            model = ByteBuffer.allocateDirect(file.available()).order(ByteOrder.nativeOrder());
            byte[] chunk = new byte[32768];
            int n;
            while ((n = file.read(chunk)) != -1) model.put(chunk, 0, n);
            model.rewind();
        }
        Interpreter interpreter = new Interpreter(model, new Interpreter.Options().setNumThreads(2).setCancellable(true));
        if (interpreter.getInputTensor(0).dataType() != DataType.UINT8 ||
                !Arrays.equals(interpreter.getInputTensor(0).shape(), new int[] {1, EDGE, EDGE, 3}) ||
                interpreter.getOutputTensor(0).dataType() != DataType.FLOAT32 ||
                !Arrays.equals(interpreter.getOutputTensor(0).shape(), new int[] {1, EDGE, EDGE, 1})) {
            interpreter.close();
            throw new IllegalArgumentException();
        }
        return interpreter;
    }

    @PluginMethod public void sample(PluginCall call) {
        String rgb = call.getString("rgb", "");
        if (rgb.length() != RGB_BYTES * 4 / 3) { call.reject("Expected a square RGB crop."); return; }
        if (!busy.compareAndSet(false, true)) { call.reject("Depth model busy."); return; }
        int token = generation.get();
        try {
            worker.execute(() -> {
                byte[] raw = null;
                try {
                    if (generation.get() != token) { call.reject("Cancelled."); return; }
                    raw = Base64.decode(rgb, Base64.NO_WRAP);
                    if (raw.length != RGB_BYTES) throw new IllegalArgumentException();
                    if (engine == null) engine = open();
                    if (generation.get() != token) { call.reject("Cancelled."); return; }
                    input.clear();
                    input.put(raw).rewind();
                    output.clear();
                    long start = SystemClock.elapsedRealtime();
                    engine.run(input, output);
                    long elapsed = SystemClock.elapsedRealtime() - start;
                    if (generation.get() != token) { call.reject("Cancelled."); return; }
                    output.rewind();
                    float[] values = new float[EDGE * EDGE];
                    output.asFloatBuffer().get(values);
                    JSArray grid = new JSArray();
                    for (float value : medians(values)) {
                        if (Float.isFinite(value)) grid.put((double) value);
                        else grid.put(JSONObject.NULL);
                    }
                    JSObject result = new JSObject();
                    result.put("grid", grid);
                    result.put("ms", elapsed);
                    call.resolve(result);
                } catch (Exception | LinkageError e) {
                    call.reject("Offline depth unavailable.");
                } finally {
                    if (raw != null) Arrays.fill(raw, (byte) 0);
                    input.clear();
                    while (input.remaining() >= 8) input.putLong(0L);
                    output.clear();
                    while (output.remaining() >= 8) output.putLong(0L);
                    busy.set(false);
                }
            });
        } catch (RuntimeException e) { busy.set(false); call.reject("Depth session closed."); }
    }

    private void release() {
        generation.incrementAndGet();
        synchronized (lock) {
            if (engine != null) {
                try { engine.setCancelled(true); } catch (RuntimeException ignored) {}
            }
        }
        if (!worker.isShutdown()) worker.execute(() -> {
            synchronized (lock) {
                if (engine != null) { engine.close(); engine = null; }
            }
        });
    }

    @PluginMethod public void cancel(PluginCall call) { release(); call.resolve(); }
    @Override protected void handleOnPause() { release(); }
    @Override protected void handleOnDestroy() { release(); worker.shutdown(); }
}
