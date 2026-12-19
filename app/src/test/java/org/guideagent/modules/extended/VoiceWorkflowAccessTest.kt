package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test

class VoiceWorkflowAccessTest {
    @Test fun preparationGrantIsOneUseAndExpires() {
        var now = 1000L
        val grant = PaymentPreparationGrant { now }
        assertNull(grant.consume())
        grant.grant()
        now += 119_999
        assertEquals(121_000L, grant.consume())
        assertNull(grant.consume())
        grant.grant()
        now += 120_000
        assertNull(grant.consume())
        grant.grant()
        grant.clear()
        assertNull(grant.consume())
    }

    @Test fun failedVoiceAttemptsAreTemporarilyThrottled() {
        var now = 1000L
        val limiter = VoiceAttemptLimiter { now }
        repeat(2) { limiter.failed() }
        assertEquals(0L, limiter.remainingMillis())
        limiter.failed()
        assertEquals(30_000L, limiter.remainingMillis())
        now += 30_000
        assertEquals(0L, limiter.remainingMillis())
        repeat(3) { limiter.failed() }
        limiter.reset()
        assertEquals(0L, limiter.remainingMillis())
    }
}
