package org.guideagent.web;

import java.util.Arrays;
import org.junit.Test;
import static org.junit.Assert.*;

public class GuidelineDepthGridTest {
    @Test public void shapeAndOrientationSurviveReductionAndOutliers() {
        int edge = GuidelineDepthGrid.EDGE;
        float[] values = new float[edge * edge];
        for (int i = 0; i < values.length; i++) values[i] = i / edge / 8 * 100 + i % edge / 8;
        values[7] = 10000;
        float[] grid = GuidelineDepthGrid.medians(values);
        assertEquals(576, grid.length);
        assertEquals(0, grid[0], 0);
        assertEquals(23, grid[23], 0);
        assertEquals(2300, grid[552], 0);
        assertEquals(2323, grid[575], 0);
    }

    @Test public void oneMissingCellStaysUnknown() {
        float[] values = new float[192 * 192];
        for (int y = 0; y < 8; y++) Arrays.fill(values, y * 192, y * 192 + 8, Float.NaN);
        float[] grid = GuidelineDepthGrid.medians(values);
        assertTrue(Float.isNaN(grid[0]));
        assertEquals(0, grid[1], 0);
    }

    @Test(expected = IllegalArgumentException.class) public void rejectsLowCoverage() {
        float[] values = new float[192 * 192];
        Arrays.fill(values, 0, 2000, Float.POSITIVE_INFINITY);
        GuidelineDepthGrid.medians(values);
    }

    @Test(expected = IllegalArgumentException.class) public void rejectsWrongTensor() {
        GuidelineDepthGrid.medians(new float[6]);
    }
}
