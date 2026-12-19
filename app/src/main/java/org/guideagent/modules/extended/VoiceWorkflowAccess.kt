package org.guideagent.modules.extended

import android.os.SystemClock

/** Short-lived convenience permission for a single payment preparation review. */
internal class PaymentPreparationGrant(private val clock: () -> Long) {
    private var issuedAt: Long? = null

    @Synchronized fun grant() { issuedAt = clock() }

    @Synchronized fun consume(): Long? {
        val timestamp = issuedAt ?: return null
        issuedAt = null
        return if (clock() - timestamp in 0L until 120_000L) timestamp + 120_000L else null
    }

    @Synchronized fun clear() { issuedAt = null }
}

internal class VoiceAttemptLimiter(private val clock: () -> Long) {
    private var failures = 0
    private var blockedUntil = 0L

    @Synchronized fun remainingMillis(): Long = (blockedUntil - clock()).coerceAtLeast(0L)

    @Synchronized fun failed() {
        if (remainingMillis() > 0) return
        failures++
        if (failures >= 3) {
            failures = 0
            blockedUntil = clock() + 30_000L
        }
    }

    @Synchronized fun reset() {
        failures = 0
        blockedUntil = 0L
    }
}

internal object VoiceWorkflowAccess {
    private val grant = PaymentPreparationGrant(SystemClock::elapsedRealtime)
    internal val attempts = VoiceAttemptLimiter(SystemClock::elapsedRealtime)

    fun grantPaymentPreparation() = grant.grant()
    fun consumePaymentPreparation(): Long? = grant.consume()
    fun clearPaymentPreparation() = grant.clear()
}
