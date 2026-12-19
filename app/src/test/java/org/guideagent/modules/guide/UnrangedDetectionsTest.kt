package org.guideagent.modules.guide

import org.guideagent.core.GuideAid
import org.guideagent.core.Priority
import org.junit.Assert.*
import org.junit.Test

class UnrangedDetectionsTest {
    private val floor = (1..9).flatMap { row ->
        (-12..12).map { column -> GroundPoint(column * 0.10f, row * 0.20f, 0f, 0.75f) }
    }
    private val envelope = MobilityEnvelope(GuideAid.ON_FOOT, 0.7f, 0f)

    @Test fun cameraOnlyGuideChecksTheRequestedSideAndKeepsCentralHazardsFirst() {
        val bench = GuideDetection("bench", 0.02f, 0.22f, 0.29f, 0.90f)
        val person = GuideDetection("person", 0.40f, 0.30f, 0.59f, 0.76f)
        assertNull(relativeGuideEvent(listOf(bench), null))
        assertNull(relativeGuideEvent(listOf(bench), null, Direction.RIGHT))
        assertEquals("Bench, left, distance unavailable.",
            relativeGuideEvent(listOf(bench), null, Direction.LEFT)?.message)
        assertEquals("Person, ahead, distance unavailable.",
            relativeGuideEvent(listOf(bench, person), null, Direction.LEFT)?.message)
    }

    @Test fun aNearbyBoxExtendingIntoAnotherCorridorAlsoBlocksThatOpening() {
        val chair = GuideDetection("chair", 0.38f, 0.20f, 0.84f, 0.85f)
        assertEquals(Direction.AHEAD, chair.direction)
        val blocked = occupiedDirections(listOf(chair to 1.5f), envelope.horizon)
        assertEquals(setOf(Direction.AHEAD, Direction.RIGHT), blocked)
        val result = GuideGeometry().assess(floor, true, envelope, Direction.RIGHT, unresolvedDirections = blocked)
        assertTrue(result.optionsSummary().contains("insufficient clearance"))
        assertTrue(occupiedDirections(listOf(chair to 4f), envelope.horizon).isEmpty())
    }

    @Test fun measuredFloorDoesNotClearDirectionsCoveredByAnUnmeasuredBox() {
        val chair = GuideDetection("chair", 0.14f, 0.30f, 0.55f, 0.85f)
        val unresolved = UnrangedDetections(listOf(chair))
        assertEquals(setOf(Direction.LEFT, Direction.AHEAD), unresolved.directions)
        val caution = requireNotNull(unresolved.warning(null))
        assertEquals(Priority.WARNING, caution.priority)
        assertEquals("Chair, left, distance unavailable.", caution.message)
        assertEquals("कुर्सी, बाईं ओर, दूरी पता नहीं चल रही। रास्ता जाँचिए।",
            org.guideagent.core.localizeAlert(caution, "hi-IN"))
        val geometry = GuideGeometry()
        val result = geometry.assess(floor, true, envelope, unresolvedDirections = unresolved.directions)
        assertTrue(result.corridors.all { it.observedGround })
        assertEquals(listOf(Direction.RIGHT), result.corridors.filter { it.hasClearanceEvidence }.map { it.direction })
        assertTrue(result.optionsSummary().startsWith("Ground and space observed right."))
        val requested = geometry.assess(floor, true, envelope, Direction.AHEAD, unresolvedDirections = unresolved.directions)
        assertTrue(requested.optionsSummary().contains("insufficient clearance"))
    }

    @Test fun peripheralUnknownStaysQuietUntilRequestedButCannotBecomeAnOpening() {
        val person = GuideDetection("person", 0.72f, 0.12f, 0.89f, 0.78f)
        val unresolved = UnrangedDetections(listOf(person))
        assertNull(unresolved.warning(null))
        assertNull(unresolved.warning(Direction.LEFT))
        assertEquals("Person, right, distance unavailable.", unresolved.warning(Direction.RIGHT)?.message)
        val obstacle = listOf(GroundPoint(-0.05f, 1.4f, 0.8f, 0.6f), GroundPoint(0.05f, 1.45f, 0.8f, 0.62f))
        val geometry = GuideGeometry()
        fun frame(at: Long, blocked: Set<Direction>) = geometry.assess(floor + obstacle, true, envelope,
            Direction.RIGHT, observedAtMillis = at, unresolvedDirections = blocked)
        assertNull(frame(100L, emptySet()).alternative)
        assertNull(frame(200L, emptySet()).alternative)
        assertEquals(Direction.RIGHT, frame(300L, emptySet()).alternative)
        assertNull(frame(400L, unresolved.directions).alternative)
        assertNull(frame(500L, emptySet()).alternative)
        assertNull(frame(600L, emptySet()).alternative)
        assertNull(frame(1_500L, emptySet()).alternative)
        assertNull(frame(1_500L, emptySet()).alternative)
        assertNull(frame(1_600L, emptySet()).alternative)
        assertEquals(Direction.RIGHT, frame(1_700L, emptySet()).alternative)
    }
}
