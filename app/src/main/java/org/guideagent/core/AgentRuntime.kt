package org.guideagent.core

import android.content.Context
import org.guideagent.assistant.AssistantBackend
import org.guideagent.assistant.SqliteAssistantHistory
import org.guideagent.voice.ElevenLabsApi
import org.guideagent.voice.ElevenLabsSpeechOutput

class AgentRuntime private constructor(context: Context) {
    private val database = AgentDatabase(context)
    val store = ProfileStore(database, context)
    internal val trustedContact = TrustedContactStore(database)
    @Volatile var profile = store.load()
        private set
    var profilePersisted = true
        private set
    internal val assistant = AssistantBackend(SqliteAssistantHistory(database), { profile.keepRequestHistory })
    internal val voiceApi = ElevenLabsApi()
    internal var voiceStatus = "Tap Speak to start."
        private set
    internal var voiceStatusListener: ((String) -> Unit)? = null
    private val speech = ElevenLabsSpeechOutput(voiceApi, { profile }) { updateVoiceStatus(it) }
    private val vibration = VibrationOutput(context) { profile }
    val text = TextOutput()
    val feedback = FeedbackEngine(listOf(speech, vibration, text))
    private var assistantSequence = 0L
    private var verifiedModeRequest: Mode? = null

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

    fun updateProfile(updated: Profile): Boolean {
        profile = updated
        if (!updated.speech) speech.clear()
        if (!updated.vibration) vibration.clear()
        profilePersisted = try {
            store.save(updated)
            true
        } catch (_: RuntimeException) {
            false
        }
        return profilePersisted
    }

    fun announceAssistant(message: String) {
        if (!profile.speech) return
        feedback.announceIfQuiet(FeedbackEvent("assistant:${++assistantSequence}", Priority.INFO,
            message, 0f, Haptic.NONE), speech)
    }

    fun cancelAssistantSpeech() = speech.cancelAssistantSpeech()

    internal fun stopSpeech() = speech.clear()

    internal fun updateVoiceStatus(message: String) {
        voiceStatus = message
        voiceStatusListener?.invoke(message)
    }

    fun speakExplicit(message: String): Boolean {
        if (feedback.current != null) return false
        speech.speakExplicit(FeedbackEvent("assistant:${++assistantSequence}", Priority.INFO,
            message, 0f, Haptic.NONE))
        return true
    }

    fun touchPulse(milliseconds: Long): Boolean {
        if (feedback.current != null) return false
        vibration.pulse(milliseconds)
        return true
    }

    internal fun queueVerifiedMode(mode: Mode) {
        verifiedModeRequest = mode
    }

    internal fun takeVerifiedMode(): Mode? = verifiedModeRequest.also { verifiedModeRequest = null }

    fun playTouchCue(cue: Haptic): Boolean {
        if (profile.assistantInput != AssistantInput.HAPTIC_FIRST) return false
        return feedback.announceIfQuiet(FeedbackEvent("touch:${++assistantSequence}", Priority.INFO,
            "", 0f, cue), vibration)
    }

    fun hasVibrator(): Boolean = vibration.hasVibrator()

    fun repeatCurrentAlert() {
        feedback.current?.let {
            if (profile.speech) speech.show(it, true)
            if (profile.vibration) vibration.show(it, true)
        }
    }

    companion object {
        private var runtime: AgentRuntime? = null
        @Synchronized
        fun get(context: Context): AgentRuntime = runtime ?: AgentRuntime(context.applicationContext)
            .also { runtime = it }
    }
}

