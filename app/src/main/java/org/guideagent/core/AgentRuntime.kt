package org.guideagent.core

import android.content.Context

class AgentRuntime private constructor(context: Context) {
    val store = ProfileStore(context)
    @Volatile var profile = store.load()
        private set
    private val speech = SpeechOutput(context) { profile }
    private val vibration = VibrationOutput(context) { profile }
    val text = TextOutput()
    val feedback = FeedbackEngine(listOf(speech, vibration, text))
    private var assistantSequence = 0L

    var controlActive = false
        private set
    var controlStatus = "Control paused"
        private set
    var controlListener: ((Boolean, String) -> Unit)? = null

    fun reportControl(active: Boolean, status: String) {
        if (controlActive == active && controlStatus == status) return
        controlActive = active
        controlStatus = status
        controlListener?.invoke(active, status)
    }

    fun updateProfile(updated: Profile) {
        profile = updated
        store.save(updated)
        if (!updated.speech) speech.clear()
        if (!updated.vibration) vibration.clear()
    }

    fun announceAssistant(message: String) {
        if (!profile.speech) return
        feedback.announceIfQuiet(FeedbackEvent("assistant:${++assistantSequence}", Priority.INFO,
            message, 0f, Haptic.NONE), speech)
    }

    fun cancelAssistantSpeech() = speech.cancelAssistantSpeech()

    fun repeatCurrentAlert() {
        feedback.current?.let { speech.show(it, true) }
    }

    companion object {
        private var runtime: AgentRuntime? = null
        fun get(context: Context): AgentRuntime = runtime ?: AgentRuntime(context.applicationContext)
            .also { runtime = it }
    }
}

