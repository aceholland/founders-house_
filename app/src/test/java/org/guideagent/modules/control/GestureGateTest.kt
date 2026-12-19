package org.guideagent.modules.control

import org.junit.Assert.*
import org.junit.Test

class GestureGateTest {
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

