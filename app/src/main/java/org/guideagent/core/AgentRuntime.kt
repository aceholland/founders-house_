package org.guideagent.core

import android.content.Context
import org.guideagent.assistant.AssistantBackend
import org.guideagent.assistant.SqliteAssistantHistory

class AgentRuntime private constructor(context: Context) {
    private val database = AgentDatabase(context)
    val store = ProfileStore(database, context)
    internal val trustedContact = TrustedContactStore(database)
    @Volatile var profile = store.load()
        private set
    var profilePersisted = true
        private set
    internal val assistant = AssistantBackend(SqliteAssistantHistory(database), { profile.keepRequestHistory })
    private val speech = SpeechOutput(context) { profile }
    private val vibration = VibrationOutput(context) { profile }
    private val spatial = SpatialToneOutput { profile }
    val text = TextOutput()
    internal val braille = BrailleAlertOutput { profile }
    val feedback = FeedbackEngine(listOf(speech, vibration, text, spatial, braille))
    private var assistantSequence = 0L
    private var verifiedModeRequest: Mode? = null
    private var verifiedGuideRequest: String? = null
    private var gestureRequest: String? = null
    private var routeGuideRequested = false

    var controlActive = false
        private set
    var controlStatus = "Control paused"
        private set
    var controlListener: ((Boolean, String) -> Unit)? = null
    internal var controlSampleListener: (() -> Unit)? = null

    internal fun reportControlSample() { controlSampleListener?.invoke() }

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
        if (!updated.spatialTones) spatial.clear()
        braille.refreshProfile()
        profilePersisted = try {
            store.save(updated)
            true
        } catch (_: RuntimeException) {
            false
        }
        return profilePersisted
    }

    fun announceAssistant(message: String, language: String? = null, onUnavailable: ((String) -> Unit)? = null) {
        if (!profile.speech) return
        if (feedback.current?.priority in setOf(Priority.WARNING, Priority.DANGER)) {
            onUnavailable?.invoke("An active sensor alert has priority.")
            return
        }
        val reply = FeedbackEvent("assistant:${++assistantSequence}", Priority.INFO, message, 0f, Haptic.NONE)
        speech.announceAssistant(reply, language, onUnavailable)
    }

    fun cancelAssistantSpeech() = speech.cancelAssistantSpeech()
    internal val speaking get() = speech.speaking

    /** Transient operating cues never become sensor alerts or Braille history. */
    internal fun confirmOperation(message: String, cue: Haptic, onSpeechUnavailable: (String) -> Unit): Boolean {
        if (feedback.current != null) return false
        if (profile.vibration) feedback.announceIfQuiet(FeedbackEvent("operation", Priority.INFO,
            "", 0f, cue), vibration)
        if (profile.speech) announceAssistant(message, onUnavailable = onSpeechUnavailable)
        return true
    }

    fun speakExplicit(message: String, language: String? = null, onUnavailable: ((String) -> Unit)? = null): Boolean {
        return speakPrompt(message, language, onUnavailable, null)
    }

    internal fun speakPrompt(message: String, language: String?, onUnavailable: ((String) -> Unit)?, onSpoken: (() -> Unit)?): Boolean {
        if (feedback.current?.priority in setOf(Priority.WARNING, Priority.DANGER)) return false
        speech.speakExplicit(FeedbackEvent("assistant:${++assistantSequence}", Priority.INFO,
            message, 0f, Haptic.NONE), language, onUnavailable, onSpoken)
        return true
    }

    fun touchPulse(milliseconds: Long): Boolean {
        if (feedback.current?.priority in setOf(Priority.WARNING, Priority.DANGER)) return false
        vibration.pulse(milliseconds)
        return true
    }

    internal fun queueVerifiedMode(mode: Mode) {
        verifiedModeRequest = mode
    }

    internal fun takeVerifiedMode(): Mode? = verifiedModeRequest.also { verifiedModeRequest = null }

    internal fun queueVerifiedGuideRequest(request: String) { verifiedGuideRequest = request }
    internal fun takeVerifiedGuideRequest(): String? = verifiedGuideRequest.also { verifiedGuideRequest = null }
    internal fun queueGestureRequest(request: String) { gestureRequest = request }
    internal fun takeGestureRequest(): String? = gestureRequest.also { gestureRequest = null }
    internal fun queueRouteGuideRequest() { routeGuideRequested = true }
    internal fun takeRouteGuideRequest(): Boolean = routeGuideRequested.also { routeGuideRequested = false }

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
            if (profile.spatialTones) spatial.show(it, true)
        }
    }

    companion object {
        private var runtime: AgentRuntime? = null
        @Synchronized
        fun get(context: Context): AgentRuntime = runtime ?: AgentRuntime(context.applicationContext)
            .also { runtime = it }
    }
}

