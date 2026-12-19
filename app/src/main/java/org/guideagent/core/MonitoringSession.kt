package org.guideagent.core

/** A selected sensor can still be opening, waiting for input or no longer receiving it. */
internal class MonitoringSession(private val now: () -> Long) {
    enum class State { OFF, STARTING, WAITING, RECEIVING, STALLED }

    var mode = Mode.IDLE
        private set
    private var started = 0L
    private var lastSample: Long? = null

    fun start(mode: Mode) {
        this.mode = mode
        started = now()
        lastSample = null
    }

    /** True only for the first processed sample of this run. */
    fun sample(source: Mode): Boolean {
        if (source != mode || mode == Mode.IDLE) return false
        val first = lastSample == null
        lastSample = now()
        return first
    }

    fun state(): State {
        if (mode == Mode.IDLE) return State.OFF
        val at = now()
        val last = lastSample
        return when {
            last == null && at - started < 12_000 -> State.STARTING
            last == null -> State.WAITING
            at - last < 8_000 -> State.RECEIVING
            else -> State.STALLED
        }
    }
}
