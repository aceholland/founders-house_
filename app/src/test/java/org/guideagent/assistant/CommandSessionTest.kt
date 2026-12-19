package org.guideagent.assistant

import org.junit.Assert.*
import org.junit.Test

class CommandSessionTest {
    @Test fun voiceWaitsForBothRoutingAndSpeechToFinish() {
        var now = 1000L
        var output = false
        val session = CommandSession({ output }, { fail("No action on a partial result") }, { now })
        assertTrue(session.acceptingAudio())
        session.busy = true
        assertFalse(session.acceptingAudio())
        session.busy = false
        output = true
        now += 600
        assertFalse(session.acceptingAudio())
        output = false
        now += 449
        assertFalse(session.acceptingAudio())
        now++
        assertTrue(session.acceptingAudio())
    }
}
