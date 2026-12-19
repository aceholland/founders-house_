package org.guideagent.modules.extended

import android.app.Activity
import android.app.AlertDialog
import android.os.SystemClock
import android.view.View
import android.widget.ScrollView
import org.guideagent.core.AgentRuntime
import org.guideagent.core.Priority
import org.guideagent.ui.GuideUi

/** Voice verification for a bounded guide request, while the parent Guide camera remains active. */
internal class InlineGuideVoiceDialog(
    private val activity: Activity,
    private val runtime: AgentRuntime,
    private val verified: (String) -> Unit,
    private val closed: () -> Unit
) {
    private val ui = GuideUi(activity)
    private val capture = SpeakerChallengeCapture(activity, runtime.voiceApi)
    private val store = VoiceTemplateStore(activity)
    private var challenge = VoiceWorkflowCommands.issue(SystemClock.elapsedRealtime())
    private var active = true
    private val status = ui.label("", 18, ui.primary).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val phrase = ui.label("", 21, ui.primary, true)
    private val recordButton = ui.button("Record challenge and guide command", true, ::beginCapture)
    private val replay = ui.button("Hear challenge", false, ::speakChallenge)
    private val root = ui.column().apply {
        setPadding(ui.dp(20), ui.dp(8), ui.dp(20), ui.dp(12))
        addView(ui.label("Guide monitoring continues during this request. A hazard alert ends the voice session.", 17, ui.primary))
        addView(ui.label("ElevenLabs transcribes the challenge and command audio. Your phone checks your voice against your saved speaker template.", 17, ui.secondary))
        addView(phrase)
        addView(status)
        addView(replay)
        addView(recordButton)
        addView(ui.label("Available guide commands", 18, ui.primary, true))
        addView(ui.label(VoiceWorkflowCommands.guideCommands.joinToString("\n"), 16, ui.secondary))
    }
    private val dialog = AlertDialog.Builder(activity).setTitle("Verified guide request")
        .setView(ScrollView(activity).apply { addView(root) })
        .setNegativeButton("Cancel", null).create()

    fun show() {
        VoiceWorkflowAccess.clearPaymentPreparation()
        dialog.setOnDismissListener {
            active = false
            capture.cancel()
            runtime.cancelAssistantSpeech()
            closed()
        }
        updatePhrase()
        dialog.show()
        speakChallenge()
    }

    fun dismiss() { if (active) dialog.dismiss() }

    private fun updatePhrase() {
        phrase.text = challenge.phrase.replaceFirstChar { it.uppercase() }
        status.text = "Say the complete challenge followed by one guide command."
    }

    private fun speakChallenge() {
        if (!active || capture.running) return
        if (!runtime.speakExplicit("Say ${challenge.phrase}. Then say your guide command."))
            status.text = "An obstacle or sound alert has priority. Wait before speaking."
    }

    private fun beginCapture() {
        if (!active || capture.running || runtime.feedback.current?.priority in setOf(Priority.WARNING, Priority.DANGER)) return
        val wait = VoiceWorkflowAccess.attempts.remainingMillis()
        if (wait > 0L) {
            status.text = "Try again in ${(wait + 999L) / 1_000L} seconds."
            return
        }
        if (!challenge.isFresh(SystemClock.elapsedRealtime())) {
            challenge = VoiceWorkflowCommands.issue(SystemClock.elapsedRealtime())
            updatePhrase()
            speakChallenge()
            return
        }
        val issued = challenge
        runtime.cancelAssistantSpeech()
        val started = capture.start(ready = {
            if (active) {
                status.text = "Listening. Speak the challenge and command."
                runtime.touchPulse(120L)
            }
        }, complete = { outcome -> complete(issued, outcome) })
        if (started) {
            recordButton.isEnabled = false
            replay.isEnabled = false
            status.text = "Preparing voice models. Guide monitoring remains on."
        }
    }

    private fun complete(issued: IssuedVoiceChallenge, outcome: VoiceCaptureOutcome) {
        val spoken = outcome as? VoiceCaptureOutcome.Spoken
        if (!active || runtime.feedback.current?.priority in setOf(Priority.WARNING, Priority.DANGER)) {
            spoken?.sample?.erase()
            dismiss()
            return
        }
        if (spoken == null) {
            val message = when (outcome) {
                is VoiceCaptureOutcome.Unclear -> outcome.message
                is VoiceCaptureOutcome.Unavailable -> outcome.message
                else -> "The request could not be read."
            }
            retry(message, outcome is VoiceCaptureOutcome.Unclear)
            return
        }
        try {
            val request = if (issued.isFresh(SystemClock.elapsedRealtime()))
                VoiceWorkflowCommands.parseRequest(issued, spoken.transcript) else null
            val instruction = request?.action as? VoiceWorkflowAction.GuideInstruction
            val template = runCatching { store.load() }.getOrNull()
            val matches = if (template == null) false else try {
                VoiceSpeakerMatcher.matches(template, spoken.sample)
            } finally { template.fill(0f) }
            if (instruction == null || !matches) {
                retry("Voice or guide request was uncertain. Use a fresh challenge.", count = true)
                return
            }
            VoiceWorkflowAccess.attempts.reset()
            dismiss()
            verified(instruction.request)
        } finally { spoken.sample.erase() }
    }

    private fun retry(message: String, count: Boolean) {
        if (count) VoiceWorkflowAccess.attempts.failed()
        challenge = VoiceWorkflowCommands.issue(SystemClock.elapsedRealtime())
        updatePhrase()
        status.text = message
        recordButton.isEnabled = true
        replay.isEnabled = true
        runtime.speakExplicit(message)
    }
}
