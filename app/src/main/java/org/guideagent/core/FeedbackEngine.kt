package org.guideagent.core

enum class Priority { INFO, WARNING, DANGER }

enum class Haptic {
    NONE, DISTANT, NEAR, VERY_NEAR, STOP, SIREN, HORN, ALARM, DOORBELL, KNOCK, SHOUT, ACTION,
    TOUCH_GUIDE, TOUCH_SOUND, TOUCH_CONTROL, TOUCH_PAUSED, TOUCH_ATTENTION;

    fun timings(): LongArray = when (this) {
        NONE -> longArrayOf()
        DISTANT -> longArrayOf(0, 100, 420, 100)
        NEAR -> longArrayOf(0, 100, 230, 100, 230, 100)
        VERY_NEAR -> longArrayOf(0, 100, 80, 100, 80, 100, 80, 100)
        STOP -> longArrayOf(0, 700, 100, 700, 100, 700)
        SIREN -> longArrayOf(0, 450, 150, 250, 150, 450)
        HORN -> longArrayOf(0, 150, 75, 650)
        ALARM -> longArrayOf(0, 300, 100, 300, 100, 300)
        DOORBELL -> longArrayOf(0, 250, 180, 100)
        KNOCK -> longArrayOf(0, 70, 100, 70, 100, 70)
        SHOUT -> longArrayOf(0, 180, 100, 180, 100, 420)
        ACTION -> longArrayOf(0, 70)
        // Menu cues start with two very short pulses and a pause, unlike sensor alert signatures.
        TOUCH_GUIDE -> longArrayOf(0, 50, 50, 50, 250, 140)
        TOUCH_SOUND -> longArrayOf(0, 50, 50, 50, 250, 140, 100, 140)
        TOUCH_CONTROL -> longArrayOf(0, 50, 50, 50, 250, 140, 100, 140, 100, 140)
        TOUCH_PAUSED -> longArrayOf(0, 50, 50, 50, 250, 500)
        TOUCH_ATTENTION -> longArrayOf(0, 50, 50, 50, 250, 300, 120, 300)
    }

    companion object {
        fun modeCue(mode: Mode): Haptic = when (mode) {
            Mode.GUIDE -> TOUCH_GUIDE
            Mode.SOUND -> TOUCH_SOUND
            Mode.CONTROL -> TOUCH_CONTROL
            Mode.IDLE -> TOUCH_PAUSED
        }
    }
}

data class FeedbackEvent(
    val key: String,
    val priority: Priority,
    val message: String,
    val risk: Float,
    val haptic: Haptic,
    val spatialPan: Float? = null
)

interface FeedbackOutput {
    fun show(event: FeedbackEvent, interrupt: Boolean)
    fun clear()
}

/**
 * The current candidates are replaced atomically per producer. All callers dispatch on
 * the main thread. Stable message and haptic bands suppress repeated announcements.
 */
class FeedbackEngine(private val outputs: List<FeedbackOutput>) {
    private val candidates = linkedMapOf<String, List<FeedbackEvent>>()
    var current: FeedbackEvent? = null
        private set

    fun replace(source: String, events: List<FeedbackEvent>) {
        if (events.isEmpty()) candidates.remove(source) else candidates[source] = events.toList()
        update()
    }

    fun clear(source: String) = replace(source, emptyList())

    /** User-initiated speech and touch cues wait for a quiet sensor state. */
    fun announceIfQuiet(event: FeedbackEvent, output: FeedbackOutput): Boolean {
        require(event.priority == Priority.INFO)
        if (current != null) return false
        output.show(event, false)
        return true
    }

    fun reset() {
        candidates.clear()
        update()
    }

    private fun update() {
        val previous = current
        val highest = candidates.values.flatten().maxWithOrNull(
            compareBy<FeedbackEvent> { it.priority }.thenBy { it.risk }
        )
        current = highest
        if (highest == null) {
            if (previous != null) outputs.forEach { it.clear() }
            return
        }
        if (previous?.key == highest.key && previous.priority == highest.priority &&
            previous.message == highest.message && previous.haptic == highest.haptic &&
            previous.spatialPan == highest.spatialPan) return
        val interrupt = highest.priority == Priority.DANGER || previous != null
        outputs.forEach { it.show(highest, interrupt) }
    }
}

