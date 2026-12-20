package org.guideagent.web;

import java.nio.ByteBuffer;
import java.util.Arrays;

/** Inherited Guide Vosk thresholds. These are experimental accessibility cues,
 * not financial authentication or a liveness guarantee. */
final class VoiceSamples {
    static final int DIM = 128;
    static final int ROUNDS = 3;
    private final float[][] samples = new float[ROUNDS][];
    int count;

    static void normalize(float[] vector) {
        if (vector.length != DIM) throw new IllegalArgumentException();
        double length = Math.sqrt(dot(vector, vector));
        if (!Double.isFinite(length) || length <= 1e-9) throw new IllegalArgumentException();
        for (int i = 0; i < DIM; i++) vector[i] /= length;
    }

    private static double dot(float[] a, float[] b) {
        double sum = 0;
        for (int i = 0; i < DIM; i++) sum += (double) a[i] * b[i];
        return sum;
    }

    boolean add(float[] unit) {
        if (count >= ROUNDS) return false;
        for (int j = 0; j < count; j++) {
            if (dot(samples[j], unit) < 0.60) return false;
        }
        samples[count++] = unit.clone();
        return true;
    }

    byte[] template() {
        if (count != ROUNDS) throw new IllegalStateException();
        float[] average = new float[DIM];
        try {
            for (float[] sample : samples) {
                for (int i = 0; i < DIM; i++) average[i] += sample[i];
            }
            normalize(average);
            ByteBuffer bytes = ByteBuffer.allocate(DIM * 4);
            for (float value : average) bytes.putFloat(value);
            return bytes.array();
        } finally { Arrays.fill(average, 0); }
    }

    static boolean matches(byte[] plain, float[] unit) {
        if (plain.length != DIM * 4) return false;
        float[] enrolled = new float[DIM];
        try {
            ByteBuffer.wrap(plain).asFloatBuffer().get(enrolled);
            normalize(enrolled);
            return dot(unit, enrolled) >= 0.72;
        } finally { Arrays.fill(enrolled, 0); }
    }

    void clear() {
        for (int i = 0; i < count; i++) {
            Arrays.fill(samples[i], 0);
            samples[i] = null;
        }
        count = 0;
    }
}
