package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test

class KioskTargetMatcherTest {
    @Test fun locateUniqueVisibleLabelAndDisambiguateDuplicates() {
        val line = OcrLine("Pay now", 88f, 0.8f, 0.8f)
        assertEquals(KioskTarget.Located(line, true), findKioskTarget("PAY NOW", listOf(line)))
        assertEquals(KioskTarget.Located(line, false), findKioskTarget("Pay", listOf(line)))
        assertTrue(findKioskTarget("Pay", listOf(line, OcrLine("Pay later", 70f, 0.2f, 0.5f))) is KioskTarget.Ambiguous)
        assertEquals(KioskTarget.Missing, findKioskTarget("ay", listOf(line)))
        assertEquals(KioskTarget.Uncertain, findKioskTarget("Pay", listOf(line.copy(confidence = 40f))))
    }
}
