package org.guideagent.core

import org.junit.Assert.*
import org.junit.Test

class FeedbackEngineTest {
    private class RecordingOutput : FeedbackOutput {
        val shown = mutableListOf<Pair<FeedbackEvent, Boolean>>()
        var clears = 0
        override fun show(event: FeedbackEvent, interrupt: Boolean) { shown.add(event to interrupt) }
        override fun clear() { clears++ }
    }

    private fun event(key: String, priority: Priority, risk: Float = 1f) =
        FeedbackEvent(key, priority, key, risk, Haptic.NEAR)

    @Test fun dangerInterruptsAndSuppressesLowerPriority() {
        val output = RecordingOutput()
        val engine = FeedbackEngine(listOf(output))
        val warning = event("obstacle", Priority.WARNING, 99f)
        val danger = event("stop", Priority.DANGER, 1f)
        engine.replace("guide", listOf(warning))
        engine.replace("shield", listOf(danger))
        engine.replace("sound", listOf(event("siren", Priority.WARNING, 100f)))
        assertEquals(listOf(warning, danger), output.shown.map { it.first })
        assertTrue(output.shown.last().second)
    }

    @Test fun samePrioritySpeaksOnlyHighestRisk() {
        val output = RecordingOutput()
        val engine = FeedbackEngine(listOf(output))
        val highest = event("near", Priority.WARNING, 2f)
        engine.replace("guide", listOf(event("far", Priority.WARNING), highest))
        assertEquals(highest, engine.current)
        assertEquals(1, output.shown.size)
    }

    @Test fun repeatedEventAndRiskJitterStayQuiet() {
        val output = RecordingOutput()
        val engine = FeedbackEngine(listOf(output))
        val first = event("chair", Priority.WARNING)
        engine.replace("guide", listOf(first))
        engine.replace("guide", listOf(first.copy(risk = 1.2f)))
        assertEquals(1, output.shown.size)
        engine.replace("guide", listOf(first.copy(message = "Chair, left, 1 metre")))
        assertEquals(2, output.shown.size)
    }

    @Test fun clearedDangerRevealsCurrentWarningThenClears() {
        val output = RecordingOutput()
        val engine = FeedbackEngine(listOf(output))
        val warning = event("horn", Priority.WARNING)
        engine.replace("guide", listOf(event("stop", Priority.DANGER)))
        engine.replace("sound", listOf(warning))
        engine.clear("guide")
        assertEquals(warning, output.shown.last().first)
        engine.clear("sound")
        engine.reset()
        assertNull(engine.current)
        assertEquals(1, output.clears)
    }

    @Test fun assistantSpeechIsTransientAndDangerInterruptsIt() {
        val speech = RecordingOutput()
        val other = RecordingOutput()
        val engine = FeedbackEngine(listOf(speech, other))
        val reply = FeedbackEvent("assistant:1", Priority.INFO, "Guide ready", 0f, Haptic.NONE)
        assertTrue(engine.announceIfQuiet(reply, speech))
        assertNull(engine.current)
        assertTrue(other.shown.isEmpty())
        val danger = event("stop", Priority.DANGER)
        engine.replace("guide", listOf(danger))
        assertEquals(danger, speech.shown.last().first)
        assertTrue(speech.shown.last().second)
        assertFalse(engine.announceIfQuiet(reply, speech))
        assertEquals(2, speech.shown.size)
    }

    @Test fun touchCuesAreDistinctAndNeverOverrideAnActiveSensorAlert() {
        val vibration = RecordingOutput()
        val speech = RecordingOutput()
        val engine = FeedbackEngine(listOf(vibration, speech))
        val touch = FeedbackEvent("touch:1", Priority.INFO, "", 0f, Haptic.TOUCH_GUIDE)
        assertTrue(engine.announceIfQuiet(touch, vibration))
        assertTrue(speech.shown.isEmpty())
        assertNull(engine.current)
        val danger = FeedbackEvent("stop", Priority.DANGER, "STOP", 1f, Haptic.STOP)
        engine.replace("shield", listOf(danger))
        assertEquals(danger, vibration.shown.last().first)
        assertTrue(vibration.shown.last().second)
        assertFalse(engine.announceIfQuiet(touch, vibration))
        assertEquals(2, vibration.shown.size)
        val signatures = Haptic.entries.map { it.timings().toList() }
        assertEquals(signatures.size, signatures.toSet().size)
        assertEquals(Haptic.TOUCH_SOUND, Haptic.modeCue(Mode.SOUND))
    }
}

