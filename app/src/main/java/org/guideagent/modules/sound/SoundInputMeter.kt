/*
 * Adapted from vortex24nair/HaptiListen, backend/audio.py, backend/detector.py
 * and frontend/app.js (MIT). Copyright (c) 2026 Ishan Nair.
 * Kotlin, five accessible level bands, sustained zero detection and gap resets.
 * See assets/licenses/HaptiListen-MIT.txt.
 */
package org.guideagent.modules.sound

import kotlin.math.ceil
import kotlin.math.log10
import kotlin.math.sqrt

/** A relative microphone indicator, never a sound-pressure or distance measurement. */
internal class SoundInputMeter {
    private val levels = ArrayDeque<Double>(6)
    private var lastAt: Long? = null
    private var emptyWindows = 0

    fun describe(samples: FloatArray, now: Long): String {
        if (lastAt?.let { now - it in consecutiveSoundWindowMs } != true) {
            levels.clear()
            emptyWindows = 0
        }
        lastAt = now
        val energy = samples.sumOf { it.toDouble() * it }
        val rms = if (samples.isEmpty() || !energy.isFinite()) 0.0 else sqrt(energy / samples.size)
        val db = 20.0 * log10(rms.coerceAtLeast(1e-9))
        if (levels.size == 6) levels.removeFirst()
        levels.addLast(db)
        emptyWindows = if (rms == 0.0) (emptyWindows + 1).coerceAtMost(6) else 0
        if (emptyWindows == 6) return "Listening. No mic signal. Check microphone access or try a sound."
        val band = ceil((db + 70.0) * 1.6 / 20.0).toInt().coerceIn(0, 5)
        if (band == 0) return "Listening. Very quiet input."
        val change = if (levels.size < 4) 0.0 else levels.takeLast(2).average() - levels.take(2).average()
        val trend = when {
            change > 4.0 -> ", rising"
            change < -4.0 -> ", falling"
            else -> ""
        }
        return "Listening. Mic level $band of 5$trend."
    }
}
