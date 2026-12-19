package org.guideagent.modules.extended

import org.guideagent.modules.guide.Direction
import org.guideagent.modules.guide.SceneObservation
import org.guideagent.modules.guide.SceneSnapshot
import org.guideagent.modules.guide.SceneSource
import org.junit.Assert.*
import org.junit.Test

class RouteCameraEvidenceTest {
    @Test fun rgbCameraEvidenceKeepsObjectDescriptionWithoutInventingDepth() {
        val evidence = routeEvidence(SceneSnapshot(123, SceneSource.CAMERA,
            listOf(SceneObservation("chair", Direction.RIGHT, 1.5f))))
        assertEquals(RouteEvidenceSource.CAMERA, evidence.source)
        assertEquals(123L, evidence.capturedAtMillis)
        assertTrue(evidence.summary.contains("Chair, right"))
        assertTrue(evidence.summary.contains("Distances unavailable"))
        assertFalse(evidence.summary.contains("1.5"))
    }

    @Test fun guideEvidenceCanIncludeMeasuredDepthFromItsEarlierFrame() {
        val evidence = routeEvidence(SceneSnapshot(123, SceneSource.GUIDE,
            listOf(SceneObservation("bench", Direction.LEFT, 1.5f))))
        assertEquals(RouteEvidenceSource.GUIDE, evidence.source)
        assertTrue(evidence.summary.contains("1.5 metres"))
    }
}
