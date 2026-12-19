package org.guideagent.modules.guide

import org.guideagent.core.GuideAid
import org.guideagent.core.Priority
import org.junit.Assert.*
import org.junit.Test

class GuideGeometryTest {
    private fun floor() = listOf(0.45f, 0.85f, 1.4f, 1.7f).flatMap { forward ->
        listOf(-0.45f, 0f, 0.45f).map { lateral -> GroundPoint(lateral, forward, 0f, 0.75f) }
    }

    @Test fun unknownGroundDoesNotAuthorizeAnObservedCorridor() {
        val assessment = GuideGeometry().assess(floor(), false, MobilityEnvelope(GuideAid.ON_FOOT, 0.70f, 0f))
        assertTrue(assessment.corridors.none { it.observedGround })
        assertTrue(assessment.optionsSummary().contains("insufficient clearance evidence") ||
            assessment.optionsSummary().contains("No observed corridor"))
    }

    @Test fun wheelchairEnvelopeCatchesARaisedEdgeOutsideTheWalkingWidth() {
        val edge = listOf(GroundPoint(0.54f, 0.65f, 0.11f, 0.72f),
            GroundPoint(0.55f, 0.68f, 0.12f, 0.73f))
        val walker = GuideGeometry().assess(floor() + edge, true, MobilityEnvelope(GuideAid.ON_FOOT, 0.70f, 0f))
        val wheelchair = GuideGeometry().assess(floor() + edge, true,
            MobilityEnvelope(GuideAid.MANUAL_WHEELCHAIR, 0.88f, 0f))
        assertNull(walker.hazardEvent)
        assertEquals(Priority.DANGER, wheelchair.hazardEvent?.priority)
        assertTrue(wheelchair.hazardEvent?.message?.contains("raised surface") == true)
    }

    @Test fun dropAndImmediateCollisionEvidenceOverrideDirectionalIntent() {
        val samples = floor() + listOf(
            GroundPoint(-0.05f, 1.0f, -0.32f, 0.78f),
            GroundPoint(0.10f, 1.1f, -0.30f, 0.80f))
        val geometry = GuideGeometry()
        val envelope = MobilityEnvelope(GuideAid.MANUAL_WHEELCHAIR, 0.9f, 1.2f)
        geometry.assess(samples, true, envelope, Direction.LEFT)
        val confirmed = geometry.assess(samples, true, envelope, Direction.LEFT)
        assertEquals(Priority.DANGER, confirmed.hazardEvent?.priority)
        assertTrue(confirmed.hazardEvent?.message?.contains("drop-off") == true)
        assertNull(confirmed.alternative)
    }

    @Test fun directFloorObservationRequiresBothSidesAndDistanceCoverage() {
        val assessment = GuideGeometry().assess(floor(), true,
            MobilityEnvelope(GuideAid.ON_FOOT, 0.70f, 0f), Direction.AHEAD)
        assertTrue(assessment.corridors.single { it.direction == Direction.AHEAD }.observedGround)
        assertFalse(GuideGeometry().assess(floor().filter { it.lateral >= 0f }, true,
            MobilityEnvelope(GuideAid.ON_FOOT, 0.70f, 0f))
            .corridors.single { it.direction == Direction.AHEAD }.observedGround)
    }
}
