package org.guideagent.modules.sound

import org.guideagent.core.FeedbackEvent
import org.guideagent.core.Haptic
import org.guideagent.core.Priority

// Built-in and learned sounds use the same overlapping microphone windows.
internal val consecutiveSoundWindowMs = 1L..1_600L

enum class SoundType(
    val message: String,
    val labels: Set<String>,
    val threshold: Float,
    val haptic: Haptic,
    val priority: Priority
) {
    SIREN("Siren nearby", setOf("Siren", "Civil defense siren", "Police car (siren)",
        "Ambulance (siren)", "Fire engine, fire truck (siren)"), 0.76f, Haptic.SIREN, Priority.DANGER),
    HORN("Vehicle horn nearby", setOf("Vehicle horn, car horn, honking",
        "Air horn, truck horn", "Train horn"), 0.75f, Haptic.HORN, Priority.DANGER),
    SHOUT("Possible shouting nearby", setOf("Shout", "Bellow", "Yell", "Screaming"),
        0.78f, Haptic.SHOUT, Priority.WARNING),
    ALARM("Alarm sounding", setOf("Alarm", "Alarm clock", "Smoke detector, smoke alarm",
        "Fire alarm", "Car alarm"), 0.52f, Haptic.ALARM, Priority.WARNING),
    DOORBELL("Doorbell", setOf("Doorbell", "Ding-dong"), 0.45f, Haptic.DOORBELL, Priority.INFO),
    KNOCK("Knock at the door", setOf("Knock"), 0.40f, Haptic.KNOCK, Priority.INFO);

    val roadSound: Boolean get() = this == SIREN || this == HORN || this == SHOUT
}

/** Temporal confirmation and expiry for overlapping YAMNet windows. */
class SoundAlerts {
    private data class State(var consecutive: Int = 0, var lastSeenMs: Long = Long.MIN_VALUE,
                             var score: Float = 0f, var active: Boolean = false)
    private val states = SoundType.entries.associateWith { State() }
    private var previousWindowMs: Long? = null

    fun classify(scores: Map<String, Float>, sensitivity: Float, nowMs: Long): List<FeedbackEvent> {
        val consecutiveWindow = previousWindowMs?.let { nowMs - it in consecutiveSoundWindowMs } == true
        previousWindowMs = nowMs
        val wind = maxOf(scores["Wind"] ?: 0f, scores["Wind noise (microphone)"] ?: 0f)
        return SoundType.entries.mapNotNull { type ->
            val state = states.getValue(type)
            val score = type.labels.maxOf { scores[it] ?: 0f }
            val adjustment = (0.5f - sensitivity.coerceIn(0f, 1f)) * if (type.roadSound) 0.12f else 0.30f
            val threshold = type.threshold + adjustment
            val confounder = if (type == SoundType.SHOUT) maxOf(wind, scores["Hubbub, speech noise, speech babble"] ?: 0f) else wind
            val accepted = score >= threshold && (!type.roadSound || score - confounder >= 0.22f)
            if (accepted) {
                state.consecutive = if (consecutiveWindow) (state.consecutive + 1).coerceAtMost(2) else 1
                if (!type.roadSound || state.consecutive >= 2 || score >= 0.94f) {
                    state.active = true
                    state.score = score
                    state.lastSeenMs = nowMs
                }
            } else {
                state.consecutive = 0
            }
            if (state.active && nowMs - state.lastSeenMs > 2200) state.active = false
            if (state.active) FeedbackEvent(type.name, type.priority, type.message, state.score, type.haptic)
            else null
        }
    }
}

