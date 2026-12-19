package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test

class KnownFaceAlignmentTest {
    private val target = listOf(FacePoint(40.3928f, 59.0815f), FacePoint(87.3757f, 59.0815f),
        FacePoint(64.0336f, 81.9847f), FacePoint(44.7324f, 105.5606f),
        FacePoint(83.6399f, 105.5606f))

    @Test fun alignsFrontalFivePointCropBySimilarityTransform() {
        val input = target.map { FacePoint(100 + it.x * 2, 50 + it.y * 2) }
        val alignment = KnownFaceAlignment.estimate(input, 500, 500)!!
        assertEquals(target[0].x, alignment.map(input[0]).x, 0.01f)
        assertEquals(target[0].y, alignment.map(input[0]).y, 0.01f)
        assertEquals(target[4].x, alignment.map(input[4]).x, 0.01f)
    }

    @Test fun refusesTinyOrPartlyOutOfViewFaces() {
        assertNull(KnownFaceAlignment.estimate(target.map { FacePoint(it.x * 0.3f, it.y * 0.3f) }, 500, 500))
        assertNull(KnownFaceAlignment.estimate(target.map { FacePoint(it.x * 2 - 55, it.y * 2 - 55) }, 500, 500))
    }
}
