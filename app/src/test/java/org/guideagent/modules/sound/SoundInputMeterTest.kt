package org.guideagent.modules.sound

import org.junit.Assert.*
import org.junit.Test

class SoundInputMeterTest {
    @Test fun sustainedDigitalSilenceSuggestsTroubleshootingAndRecoversOnInput() {
        val meter = SoundInputMeter()
        repeat(5) { assertFalse(meter.describe(FloatArray(10), it * 500L).contains("No mic signal")) }
        assertTrue(meter.describe(FloatArray(10), 2500L).contains("No mic signal"))
        assertTrue(meter.describe(floatArrayOf(-0.5f, 0.5f), 3000L).contains("Mic level 5 of 5"))
    }

    @Test fun nonSilentWindowsTrackTheTrendButNotAcrossAnInterruption() {
        val meter = SoundInputMeter()
        for (i in 0..1) meter.describe(floatArrayOf(-0.01f), 500L * i)
        meter.describe(floatArrayOf(0.1f), 1000L)
        assertTrue(meter.describe(floatArrayOf(0.1f), 1500L).contains("rising"))
        assertFalse(meter.describe(floatArrayOf(0.001f), 5000L).contains("falling"))
        repeat(8) { assertFalse(meter.describe(floatArrayOf(1e-6f), 5500L + 500L * it).contains("No mic signal")) }
    }
}
