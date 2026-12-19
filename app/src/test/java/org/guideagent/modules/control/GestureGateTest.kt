package org.guideagent.modules.control

import org.junit.Assert.*
import org.junit.Test

class GestureGateTest {
    @Test fun staleOrMissingFaceSamplesCannotCompleteAGesture() {
        val gate = GestureGate()
        assertFalse(gate.update(0f, 0.45f, 500, 0))
        assertFalse(gate.update(0.8f, 0.45f, 500, 100))
        assertFalse(gate.update(0.8f, 0.45f, 500, 900))
        assertFalse(gate.update(0f, 0.45f, 500, 1000))
        assertFalse(gate.update(0.8f, 0.45f, 500, 1100))
        assertFalse(gate.update(Float.NaN, 0.45f, 500, 1400))
        assertFalse(gate.update(0.8f, 0.45f, 500, 1600))
    }

    @Test fun pointerActionsRequireUnlockedFreshAndMeasuredOverlay() {
        assertTrue(pointerInputAllowed(400, 360, 740, false))
        assertFalse(pointerInputAllowed(401, 360, 740, false))
        assertFalse(pointerInputAllowed(-1, 360, 740, false))
        assertFalse(pointerInputAllowed(0, 360, 740, true))
        assertFalse(pointerInputAllowed(0, 0, 740, false))
        assertFalse(pointerInputAllowed(0, 360, 0, false))
    }

    @Test fun frontCameraRotationFollowsDisplayInOtherApps() {
        assertEquals(listOf(270, 0, 90, 180), (0..3).map { frontCameraDegrees(270, it) })
        assertEquals(listOf(90, 180, 270, 0), (0..3).map { frontCameraDegrees(90, it) })
    }

    @Test fun heldGestureFiresOnceUntilReleased() {
        val gate = GestureGate()
        assertFalse(gate.update(0f, 0.45f, 500, 0))
        assertFalse(gate.update(0.8f, 0.45f, 500, 100))
        assertFalse(gate.update(0.8f, 0.45f, 500, 599))
        assertTrue(gate.update(0.8f, 0.45f, 500, 600))
        assertFalse(gate.update(0.8f, 0.45f, 500, 1200))
        assertFalse(gate.update(0.1f, 0.45f, 500, 1300))
        assertFalse(gate.update(0.8f, 0.45f, 500, 1400))
        assertTrue(gate.update(0.8f, 0.45f, 500, 1900))
    }

    @Test fun interruptedHoldAndInitialSmileDoNotFire() {
        val gate = GestureGate()
        assertFalse(gate.update(0.8f, 0.45f, 200, 0))
        assertFalse(gate.update(0.8f, 0.45f, 200, 1000))
        assertFalse(gate.update(0f, 0.45f, 200, 1100))
        assertFalse(gate.update(0.8f, 0.45f, 200, 1200))
        assertFalse(gate.update(0.3f, 0.45f, 200, 1300))
        assertFalse(gate.update(0.8f, 0.45f, 200, 1400))
        assertTrue(gate.update(0.8f, 0.45f, 200, 1600))
    }
}

