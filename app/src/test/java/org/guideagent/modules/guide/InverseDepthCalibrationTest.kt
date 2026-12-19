package org.guideagent.modules.guide

import org.junit.Assert.*
import org.junit.Test

class InverseDepthCalibrationTest {
    @Test fun fitsSceneScaleAndShiftDespiteOutliersAndRejectsUnseenDepthRange() {
        val anchors = (1..32).map {
            val metres = 0.6f + it * 0.10f
            DepthAnchor((1f / metres - 0.10f) / 1.5f, metres)
        } + listOf(DepthAnchor(0.42f, 4.5f), DepthAnchor(0.24f, 0.38f), DepthAnchor(0.31f, 5f))
        val fit = InverseDepthCalibration.fit(anchors)
        assertNotNull(fit)
        assertEquals(2f, fit!!.estimate((0.5f - 0.10f) / 1.5f)!!, 0.06f)
        assertNull(fit.estimate(10f))
    }

    @Test fun rejectsInsufficientLandmarksAndInvertedRelationship() {
        assertNull(InverseDepthCalibration.fit(List(8) { DepthAnchor(it.toFloat(), 2f) }))
        assertNull(InverseDepthCalibration.fit(List(25) { DepthAnchor(0.1f, 1f + it * 0.1f) }))
        assertNull(InverseDepthCalibration.fit(List(25) { DepthAnchor(it * 0.1f, 1f + it * 0.1f) }))
    }
}
