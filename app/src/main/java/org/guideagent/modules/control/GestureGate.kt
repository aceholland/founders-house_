package org.guideagent.modules.control

/** A gesture must be held and then released before it can activate again. */
class GestureGate {
    private var armed = false
    private var startedAt: Long? = null

    fun update(score: Float, threshold: Float, holdMs: Int, now: Long): Boolean {
        if (score < threshold * 0.65f) {
            armed = true
            startedAt = null
            return false
        }
        if (!armed) return false
        if (score < threshold) {
            startedAt = null
            return false
        }
        val start = startedAt ?: now.also { startedAt = it }
        if (now - start < holdMs) return false
        armed = false
        startedAt = null
        return true
    }

    fun reset() {
        armed = false
        startedAt = null
    }
}

