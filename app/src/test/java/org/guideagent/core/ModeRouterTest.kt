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
}

