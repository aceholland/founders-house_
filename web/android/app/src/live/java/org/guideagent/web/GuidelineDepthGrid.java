/*
 * Adapted from Guide GuidelineDepthModel.kt and Google Research Project
 * Guideline (Copyright 2023 Google LLC, Apache-2.0). One median per region
 * instead of a full-resolution inverse-depth image crossing the bridge.
 */
package org.guideagent.web;

import java.util.Arrays;

final class GuidelineDepthGrid {
    static final int EDGE = 192, BLOCK = 8, GRID = EDGE / BLOCK;
    static final int RGB_BYTES = EDGE * EDGE * 3;

    static float[] medians(float[] values) {
        if (values.length != EDGE * EDGE) throw new IllegalArgumentException("Incorrect depth shape");
        int valid = 0;
        float[] chunk = new float[BLOCK * BLOCK];
        float[] result = new float[GRID * GRID];
        for (int y = 0; y < GRID; y++) for (int x = 0; x < GRID; x++) {
            int count = 0;
            for (int row = 0; row < BLOCK; row++) {
                int start = (y * BLOCK + row) * EDGE + x * BLOCK;
                for (int column = 0; column < BLOCK; column++) {
                    float value = values[start + column];
                    if (Float.isFinite(value)) chunk[count++] = value;
                }
            }
            valid += count;
            if (count < chunk.length * .75f) result[y * GRID + x] = Float.NaN;
            else {
                Arrays.sort(chunk, 0, count);
                result[y * GRID + x] = chunk[count / 2];
            }
        }
        if (valid < values.length * .95f) throw new IllegalArgumentException("Insufficient depth samples");
        return result;
    }
}
