package org.guideagent.modules.control

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.hypot

/** A target must first be approached intentionally. A sustained hold can click it only once. */
internal class PointerDwell {
    private var anchorX = 0f
    private var anchorY = 0f
    private var entered = 0L
    private var previous: Long? = null
    private var armed = false

    fun update(x: Float, y: Float, radius: Float, hold: Int, now: Long): Boolean {
        val last = previous
        previous = now
        if (last == null || now-last !in 1L..400L) {
            anchorX = x; anchorY = y; entered = now; armed = false
            return false
        }
        if (hypot(x-anchorX, y-anchorY) > radius * if (armed) 1f else 1.7f) {
            anchorX = x; anchorY = y; entered = now; armed = true
            return false
        }
        if (!armed || now-entered < hold) return false
        armed = false
        return true
    }
    fun reset() { previous = null; armed = false }
}

/** One Euro adaptive low-pass filter, from Casiez, Roussel and Vogel (CHI 2012). */
internal class PointerAxisFilter {
    private var lastTime: Long? = null
    private var raw = 0f
    private var filtered = 0f
    private var speed = 0f
    fun update(value: Float, now: Long): Float {
        val last = lastTime
        if (last == null || now-last !in 1L..400L) {
            speed = 0f
            filtered = value
        } else {
            val dt = (now-last) / 1000f
            fun alpha(hz: Float): Float = (1.0 / (1.0 + 1.0/(2*PI*hz*dt))).toFloat()
            speed += alpha(1f) * ((value-raw)/dt - speed)
            filtered += alpha(1.4f + 2.5f * abs(speed)) * (value-filtered)
        }
        lastTime = now
        raw = value
        return filtered
    }
    fun reset() { lastTime = null }
}
