package org.guideagent.core

/** Exactly one sensor mode owns the session. Control may stay active outside the activity. */
class ModeRouter(
    initialMode: Mode = Mode.IDLE,
    private val feedback: FeedbackEngine,
    private val start: (Mode) -> Boolean,
    private val stop: (Mode) -> Unit,
    private val changed: (Mode) -> Unit
) {
    var mode: Mode = initialMode
        private set

    fun select(requested: Mode) {
        stopCurrent()
        if (requested != Mode.IDLE && start(requested)) mode = requested
        changed(mode)
    }

    fun stopCurrent() {
        val previous = mode
        mode = Mode.IDLE
        if (previous != Mode.IDLE) stop(previous)
        feedback.reset()
        changed(mode)
    }

    fun pauseScreenModes() {
        if (mode == Mode.GUIDE || mode == Mode.SOUND) stopCurrent()
    }

    /** A sensor module has already released its resources after an asynchronous failure. */
    fun screenModeEnded(ended: Mode) {
        if (mode == ended && (ended == Mode.GUIDE || ended == Mode.SOUND)) {
            mode = Mode.IDLE
            changed(mode)
        }
    }

    fun controlEnded() {
        if (mode == Mode.CONTROL) {
            mode = Mode.IDLE
            feedback.clear("control")
            changed(mode)
        }
    }
}

