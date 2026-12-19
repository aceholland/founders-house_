package org.guideagent.modules.guide

import org.guideagent.core.Haptic
import org.guideagent.core.Priority
import org.junit.Assert.*
import org.junit.Test

class GuideRiskTest {
    @Test fun dropOffOverridesObjects() {
        val risk = GuideRisk()
        val result = risk.prioritize(listOf(Obstacle("chair", Direction.AHEAD, 0.4f, true)), true, 0.5f)!!
        assertEquals(Priority.DANGER, result.priority)
        assertEquals(Haptic.STOP, result.haptic)
        assertTrue(result.message.contains("drop-off"))
    }

    @Test fun imminentCollisionWinsEvenAgainstOtherCandidates() {
        val result = GuideRisk().prioritize(listOf(
            Obstacle("chair", Direction.AHEAD, 0.75f, true),
            Obstacle("person", Direction.LEFT, 0.9f, false)), false, 0.5f)!!
        assertEquals(Haptic.STOP, result.haptic)
    }

    @Test fun supportedNearReturnsOverrideFartherNamedObstaclesWithoutReactingToOneSpike() {
        val objects = listOf(Obstacle("chair", Direction.AHEAD, 1.2f, true))
        assertNull(supportedObstruction(0.5f, listOf(0.39f), objects, 0.75f))
        assertNull(supportedObstruction(0.5f, listOf(0.39f, 1.1f), objects, 0.75f))
        val near = requireNotNull(supportedObstruction(0.5f, listOf(0.39f, 0.42f), objects, 0.75f))
        val event = GuideRisk().prioritize(objects + near, false, 0.5f, stopRange = 0.75f)
        assertEquals(Priority.DANGER, event?.priority)
        assertEquals(Haptic.STOP, event?.haptic)
    }

    @Test fun distanceAndDirectionAreReadableAndStable() {
        val risk = GuideRisk()
        val first = Obstacle("chair", Direction.LEFT, 2.05f, false)
        assertEquals("Chair, left, 2 metres", risk.prioritize(listOf(first), false, 0.5f)!!.message)
        assertEquals("Chair, left, 2 metres", risk.prioritize(listOf(first.copy(metres = 2.29f)), false, 0.5f)!!.message)
    }

    @Test fun invalidAndDistantDepthIsQuiet() {
        assertNull(GuideRisk().prioritize(listOf(Obstacle("chair", Direction.AHEAD, Float.NaN, true),
            Obstacle("chair", Direction.AHEAD, 7f, true)), false, 0.5f))
    }
}

