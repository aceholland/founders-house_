package org.guideagent.modules.guide

import org.guideagent.core.Priority
import org.junit.Assert.*
import org.junit.Test

class ClosingObstacleTrackerTest {
    private val car = GuideDetection("car", 0.33f, 0.3f, 0.66f, 0.8f)

    @Test fun confirmedClosingTrackInterruptsBeforeFixedStopDistance() {
        val tracker = ClosingObstacleTracker()
        val values = (0..9).map { i -> tracker.update(listOf(car to (5.2f - 0.33f*i)), 150L*i).single() }
        assertNull(values.first())
        val ttc = values.last()!!
        assertTrue(ttc in 0.5f..1.8f)
        val risk = GuideRisk()
        val obstacle = Obstacle("car", Direction.AHEAD, 2.23f, true, ttc)
        assertEquals(Priority.DANGER, risk.prioritize(listOf(obstacle), false, 0.5f)?.priority)
        assertEquals(Priority.WARNING, risk.prioritize(listOf(obstacle.copy(inPath=false)), false, 0.5f)?.priority)
    }

    @Test fun ambiguousOverlapsGapsAndStationaryDepthDoNotProduceTtc() {
        val tracker = ClosingObstacleTracker()
        for (i in 0..12) assertNull(tracker.update(listOf(car to (2f + (i%2)*0.015f)), 100L*i).single())
        assertTrue(tracker.update(listOf(car to 1.95f, car to 1.9f), 1300L).all { it == null })
        assertNull(tracker.update(listOf(car to 1.75f), 1400L).single())
        assertNull(tracker.update(listOf(car to 0.8f), 2500L).single())
    }
}
