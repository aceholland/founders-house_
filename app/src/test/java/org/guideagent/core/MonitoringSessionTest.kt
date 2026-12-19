package org.guideagent.core

import org.junit.Assert.*
import org.junit.Test

class MonitoringSessionTest {
    @Test fun confirmationRequiresInputFromTheSelectedModeAndFiresOncePerRun() {
        var time = 0L
        val session = MonitoringSession { time }
        session.start(Mode.SOUND)
        assertEquals(MonitoringSession.State.STARTING, session.state())
        assertFalse(session.sample(Mode.GUIDE))
        time = 13_000
        assertEquals(MonitoringSession.State.WAITING, session.state())
        assertTrue(session.sample(Mode.SOUND))
        assertEquals(MonitoringSession.State.RECEIVING, session.state())
        time += 9_000
        assertEquals(MonitoringSession.State.STALLED, session.state())
        assertFalse(session.sample(Mode.SOUND))
        assertEquals(MonitoringSession.State.RECEIVING, session.state())
        session.start(Mode.IDLE)
        assertFalse(session.sample(Mode.SOUND))
        assertEquals(MonitoringSession.State.OFF, session.state())
        session.start(Mode.SOUND)
        assertTrue(session.sample(Mode.SOUND))
    }
}
