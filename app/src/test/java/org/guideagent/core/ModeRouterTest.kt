package org.guideagent.core

import org.junit.Assert.*
import org.junit.Test

class ModeRouterTest {
    @Test fun stopsPreviousBeforeStartingNewModeAndPausesLocalModes() {
        val calls = mutableListOf<String>()
        val router = ModeRouter(feedback = FeedbackEngine(emptyList()),
            start = { calls += "start $it"; true },
            stop = { calls += "stop $it" }, changed = {})
        router.select(Mode.GUIDE)
        router.select(Mode.SOUND)
        router.pauseScreenModes()
        assertEquals(listOf("start GUIDE", "stop GUIDE", "start SOUND", "stop SOUND"), calls)
        assertEquals(Mode.IDLE, router.mode)
    }

    @Test fun controlCanPersistUntilServiceEnds() {
        val router = ModeRouter(Mode.CONTROL, FeedbackEngine(emptyList()),
            start = { true }, stop = { fail("Unexpected stop") }, changed = {})
        router.pauseScreenModes()
        assertEquals(Mode.CONTROL, router.mode)
        router.controlEnded()
        assertEquals(Mode.IDLE, router.mode)
    }

    @Test fun failedScreenModeReturnsToIdleAndRetainsItsWarning() {
        val feedback = FeedbackEngine(emptyList())
        val router = ModeRouter(Mode.GUIDE, feedback, start = { true },
            stop = { fail("Module already released its sensor") }, changed = {})
        val warning = FeedbackEvent("guide-error", Priority.WARNING, "Guide stopped", 1f, Haptic.NEAR)
        feedback.replace("guide", listOf(warning))
        router.screenModeEnded(Mode.SOUND)
        assertEquals(Mode.GUIDE, router.mode)
        router.screenModeEnded(Mode.GUIDE)
        assertEquals(Mode.IDLE, router.mode)
        assertEquals(warning, feedback.current)
    }
}

