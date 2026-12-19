package org.guideagent.modules.control

import org.junit.Assert.*
import org.junit.Test

class PointerDwellTest {
    @Test fun initialCalibrationAndHoldingAfterClickCannotClickAndGapsCancel() {
        val dwell = PointerDwell()
        fun move(x: Float, t: Long) = dwell.update(x, 50f, 14f, 600, t)
        for (i in 0..6) assertFalse(move(50f, i*150L))
        assertFalse(move(80f, 1000))
        for (t in 1150L..1450L step 150) assertFalse(move(81f, t))
        assertTrue(move(81f, 1600))
        for (i in 1..6) assertFalse(move(81f, 1600L+i*150L))
        assertFalse(move(120f, 2600))
        assertFalse(move(120f, 3250))
        for (i in 1..6) assertFalse(move(120f, 3250+i*150L))
    }
}
