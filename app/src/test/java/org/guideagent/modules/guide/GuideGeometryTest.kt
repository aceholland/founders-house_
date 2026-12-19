package org.guideagent.modules.guide

import org.guideagent.core.GuideAid
import org.guideagent.core.Haptic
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
        geometry.assess(samples, true, envelope, Direction.LEFT, observedAtMillis = 1000)
        val confirmed = geometry.assess(samples, true, envelope, Direction.LEFT, observedAtMillis = 1100)
        assertEquals(Priority.DANGER, confirmed.hazardEvent?.priority)
        assertTrue(confirmed.hazardEvent?.message?.contains("drop-off") == true)
        assertNull(confirmed.alternative)
    }

    private fun surface(lateral: Float, forward: Float, height: Float) = listOf(
        GroundPoint(lateral - 0.02f, forward, height, 0.78f),
        GroundPoint(lateral + 0.02f, forward + 0.02f, height, 0.80f)
    )

    @Test fun confirmedDropBeyondBrakingDistanceStopsAndOverridesADetectedCollision() {
        val geometry = GuideGeometry()
        val envelope = MobilityEnvelope(GuideAid.ON_FOOT, 0.70f, 0f)
        val edge = surface(0f, 1.6f, -0.35f)
        assertNull(geometry.assess(edge, true, envelope, observedAtMillis = 1000).hazardEvent)
        val event = geometry.assess(edge, true, envelope, observedAtMillis = 1100).hazardEvent!!
        assertEquals(Priority.DANGER, event.priority)
        assertEquals(Haptic.STOP, event.haptic)
        assertEquals("STOP, possible drop-off ahead", event.message)
        val collision = GuideRisk().prioritize(listOf(Obstacle("chair", Direction.AHEAD, 0.4f, true)), false, 0.5f)!!
        assertTrue(event.risk > collision.risk)
    }

    @Test fun dropNearTheUserStopsImmediately() {
        val event = GuideGeometry().assess(surface(0f, 0.57f, -0.35f), true,
            MobilityEnvelope(GuideAid.ON_FOOT, 0.70f, 0f), observedAtMillis = 1000).hazardEvent!!
        assertEquals(Priority.DANGER, event.priority)
        assertEquals(Haptic.STOP, event.haptic)
    }

    @Test fun differentCorridorsAndUnrelatedDistancesCannotConfirmOneAnother() {
        val geometry = GuideGeometry()
        val envelope = MobilityEnvelope(GuideAid.ON_FOOT, 0.70f, 0f)
        val left = surface(-0.72f, 1.50f, -0.35f)
        val right = surface(0.72f, 1.50f, -0.35f)
        assertNull(geometry.assess(left, true, envelope, Direction.LEFT, 1000).hazardEvent)
        assertNull(geometry.assess(right, true, envelope, Direction.RIGHT, 1100).hazardEvent)
        val event = geometry.assess(right, true, envelope, Direction.RIGHT, 1200).hazardEvent!!
        assertEquals("STOP, possible drop-off right", event.message)

        val near = surface(0f, 0.9f, -0.35f)
        val far = surface(0f, 1.7f, -0.35f)
        assertNull(geometry.assess(near, true, envelope, observedAtMillis = 1300).hazardEvent)
        assertNull(geometry.assess(far, true, envelope, observedAtMillis = 1400).hazardEvent)
        assertEquals(Haptic.STOP, geometry.assess(far, true, envelope, observedAtMillis = 1500).hazardEvent?.haptic)
    }

    @Test fun missingDuplicateAndStaleFramesBreakDropConfirmation() {
        val geometry = GuideGeometry()
        val envelope = MobilityEnvelope(GuideAid.ON_FOOT, 0.70f, 0f)
        val edge = surface(0f, 1.6f, -0.35f)
        fun observe(at: Long, points: List<GroundPoint> = edge) =
            geometry.assess(points, true, envelope, observedAtMillis = at).hazardEvent
        assertNull(observe(1000))
        assertNull(observe(1000))
        assertNull(observe(1100))
        assertNull(observe(1200, emptyList()))
        assertNull(observe(1300))
        assertNull(observe(2100))
        assertNull(observe(2000))
        assertNull(observe(2200))
        assertEquals(Haptic.STOP, observe(2300)?.haptic)
        geometry.reset()
        assertNull(observe(2400))
    }

    @Test fun pendingDropCannotHideAnUrgentObstacleInTheSameOrRequestedCorridor() {
        val envelope = MobilityEnvelope(GuideAid.ON_FOOT, 0.70f, 1.2f)
        val drop = surface(0f, 1.0f, -0.35f)
        val same = GuideGeometry().assess(drop + surface(0f, 1.3f, 0.65f), true, envelope, observedAtMillis = 1000)
        assertEquals("STOP, obstacle ahead", same.hazardEvent?.message)
        val requested = GuideGeometry().assess(drop + surface(0.75f, 1.15f, 0.65f), true, envelope,
            Direction.RIGHT, observedAtMillis = 1000)
        assertEquals("STOP, obstacle right", requested.hazardEvent?.message)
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
