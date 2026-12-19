package org.guideagent.modules.control

/** A gesture must be held and then released before it can activate again. */
class GestureGate {
    private var armed = false
    private var startedAt: Long? = null
    private var previous: Long? = null

    fun update(score: Float, threshold: Float, holdMs: Int, now: Long): Boolean {
        if (previous?.let { now - it !in 1L..500L } == true || !score.isFinite()) reset()
        previous = now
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
        previous = null
    }
}

/** Screen rotation handling adapted from Project Gameface Android FaceLandmarkerHelper
 * (Apache-2.0, Copyright 2024 Google LLC). CameraImage applies this before tracking. */
internal fun frontCameraDegrees(sensorOrientation: Int, displayQuarterTurns: Int): Int =
    (sensorOrientation + 90 * displayQuarterTurns) % 360

internal fun pointerInputAllowed(ageMs: Long, width: Int, height: Int, locked: Boolean): Boolean =
    ageMs in 0L..400L && width > 0 && height > 0 && !locked

