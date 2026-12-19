package org.guideagent.modules.extended

import android.Manifest
import android.os.SystemClock
import android.view.View
import android.widget.LinearLayout
import org.guideagent.core.AdditionalTool
import org.guideagent.core.Priority
import org.guideagent.ui.ToolActivity

internal fun buildVoiceWorkflowPanel(host: ToolActivity): LinearLayout = VoiceWorkflowPanel(host).view

private class VoiceWorkflowPanel(private val host: ToolActivity) {
    private enum class Purpose { ENROLLMENT, WORKFLOW }

    private val ui = host.ui
    private val store = VoiceTemplateStore(host)
    private val capture = OfflineSpeakerCapture(host)
    private val voiceSupported = VoiceModels.isSupported(host)
    private val paymentOnly = host.intent.getBooleanExtra(ToolActivity.EXTRA_RETURN_TO_PAYMENT, false)
    private val registrationTool = AdditionalTool.entries.firstOrNull {
        it.name == host.intent.getStringExtra(ToolActivity.EXTRA_REGISTRATION_MATCH) &&
            VoiceWorkflowCommands.registrationCommand(it) != null
    }
    private val requiredCommand = if (paymentOnly) "prepare payment" else registrationTool?.let(VoiceWorkflowCommands::registrationCommand)
    private val enrollment = mutableListOf<SpeakerSample>()
    private var enrolled = runCatching { store.hasTemplate() }.getOrDefault(false)
    private var purpose: Purpose? = null
    private var challenge: IssuedVoiceChallenge? = null
    private var enrollmentAuthorizedAt = 0L

    val view = ui.column()
    private val enrollmentStatus = ui.label("", 20, ui.primary, true)
    private val enrollButton = ui.button("Enroll owner voice", false, ::requestEnrollment)
    private val workflowButton = ui.button("Prepare voice request", true, ::requestWorkflow)
    private val eraseButton = ui.button("Erase enrolled voice", false, ::requestErase)
    private val promptCard = ui.card(ui.neutral)
    private val promptTitle = ui.label("", 20, ui.primary, true)
    private val promptInstruction = ui.label("", 17, ui.secondary)
    private val phrase = ui.label("", 23, ui.primary, true)
    private val hearPhrase = ui.button("Hear the challenge", false, ::speakChallenge)
    private val recordButton = ui.button("Record the phrase", true, ::recordChallenge)
    private val cancelButton = ui.button("Cancel voice session", false) {
        endSession()
        host.clearResult()
        host.status("Voice session cancelled. Microphone off.")
    }
    private val hearCommands = ui.button("Hear supported commands", false) {
        host.speak(VoiceWorkflowCommands.approvedCommands.joinToString(". "))
    }

    init {
        view.addView(ui.label("Pause walking before using voice workflows. Guide and Sound monitoring pause on this screen.", 17, ui.primary))
        ui.addBlock(view, ui.card(ui.roseLight).apply {
            addView(enrollmentStatus)
            if (voiceSupported) {
                addView(ui.label("Enroll three English voice samples using your Android screen lock. Your encrypted speaker template stays on this phone.", 17, ui.primary))
                addView(enrollButton)
                addView(workflowButton)
            } else {
                addView(ui.label(VoiceModels.UNSUPPORTED_MESSAGE, 17, ui.primary))
            }
            addView(eraseButton)
        })
        view.addView(ui.label("Voice matching is experimental and can be fooled by recorded or generated speech. Payment requires separate Android and payment-app authorization.", 16, ui.secondary))
        promptCard.addView(promptTitle)
        promptCard.addView(promptInstruction)
        promptCard.addView(phrase)
        promptCard.addView(hearPhrase)
        promptCard.addView(recordButton)
        promptCard.addView(cancelButton)
        ui.addBlock(view, promptCard)
        if (requiredCommand == null) {
            val commands = ui.card()
            commands.addView(hearCommands)
            commands.addView(ui.label(VoiceWorkflowCommands.approvedCommands.joinToString("\n"), 18, ui.primary))
            host.addOptions(view, "supported commands", commands)
        }
        host.addCleanup {
            val wasActive = purpose != null
            endSession()
            host.clearResult()
            if (wasActive) host.status("Voice session ended. Microphone off.")
        }
        refreshControls()
    }

    private fun requestEnrollment() {
        if (purpose != null) return
        VoiceWorkflowAccess.clearPaymentPreparation()
        host.withPermission(Manifest.permission.RECORD_AUDIO) {
            val title = if (enrolled) "Confirm owner voice replacement" else "Confirm owner voice enrollment"
            host.authenticateDevice(title) {
                endSession()
                purpose = Purpose.ENROLLMENT
                enrollmentAuthorizedAt = SystemClock.elapsedRealtime()
                VoiceWorkflowAccess.attempts.reset()
                issueChallenge()
            }
        }
    }

    private fun requestErase() {
        if (purpose != null) return
        VoiceWorkflowAccess.clearPaymentPreparation()
        host.authenticateDevice("Confirm voice template erasure") {
            endSession()
            val erased = runCatching { store.erase() }.isSuccess
            enrolled = runCatching { store.hasTemplate() }.getOrDefault(false)
            refreshControls()
            if (erased) {
                VoiceWorkflowAccess.attempts.reset()
                host.result("Owner voice template erased.")
            } else host.status("The saved voice template could not be erased. Try again.")
        }
    }

    private fun requestWorkflow() {
        if (purpose != null || !enrolled) return
        val wait = VoiceWorkflowAccess.attempts.remainingMillis()
        if (wait > 0) {
            host.result("Voice requests paused. Try again in ${(wait + 999) / 1000} seconds.")
            return
        }
        VoiceWorkflowAccess.clearPaymentPreparation()
        host.withPermission(Manifest.permission.RECORD_AUDIO) {
            purpose = Purpose.WORKFLOW
            issueChallenge()
        }
    }

    private fun issueChallenge() {
        val operation = purpose ?: return
        val issued = VoiceWorkflowCommands.issue(SystemClock.elapsedRealtime())
        challenge = issued
        if (operation == Purpose.ENROLLMENT) {
            promptTitle.text = "Enrollment sample ${enrollment.size + 1} of ${VoiceSpeakerMatcher.ENROLLMENT_SAMPLES}"
            promptInstruction.text = "Read the complete phrase aloud at a steady pace."
        } else {
            promptTitle.text = "One-time voice challenge"
            promptInstruction.text = if (requiredCommand != null) "Read the phrase, then say $requiredCommand in the same utterance."
                else "Read the phrase, then say one supported workflow command in the same utterance."
        }
        phrase.text = issued.phrase.replaceFirstChar { it.uppercase() }
        refreshControls()
        host.status("Challenge ready. Listen to it, then start recording.")
        host.bringIntoView(promptCard)
        speakChallenge()
    }

    private fun speakChallenge() {
        val issued = challenge ?: return
        val words = when (purpose) {
            Purpose.ENROLLMENT -> "Enrollment sample ${enrollment.size + 1}. Say these words. ${issued.phrase}."
            Purpose.WORKFLOW -> if (requiredCommand != null) "Say these words. ${issued.phrase}. Then say $requiredCommand."
                else "Say these words. ${issued.phrase}. Then say your chosen workflow command."
            null -> return
        }
        host.speak(words)
    }

    private fun recordChallenge() {
        val operation = purpose ?: return
        val issued = challenge ?: return
        val now = SystemClock.elapsedRealtime()
        if (operation == Purpose.ENROLLMENT && !enrollmentAuthorized(now)) {
            endSession()
            host.result("Enrollment session expired. Confirm your device authenticator to begin again.")
            return
        }
        if (!issued.isFresh(now)) {
            issueChallenge()
            host.status("A fresh challenge is ready. Read the new phrase.")
            return
        }
        if (operation == Purpose.WORKFLOW && VoiceWorkflowAccess.attempts.remainingMillis() > 0) {
            endSession()
            host.status("Voice requests are briefly paused. Try again later.")
            return
        }
        host.runtime.cancelAssistantSpeech()
        host.clearResult()
        val started = capture.start(ready = {
            host.status("Listening now. Speak the complete phrase.")
            host.pulse(120L)
        }, complete = { outcome -> handleCapture(operation, issued, outcome) })
        if (!started) {
            host.status("The previous voice session is closing. Try again in a moment.")
            return
        }
        challenge = null
        refreshControls()
        host.status("Preparing offline voice models. Wait for the listening cue.")
    }

    private fun handleCapture(operation: Purpose, issued: IssuedVoiceChallenge, outcome: VoiceCaptureOutcome) {
        if (purpose != operation) {
            (outcome as? VoiceCaptureOutcome.Spoken)?.sample?.erase()
            return
        }
        val now = SystemClock.elapsedRealtime()
        if (operation == Purpose.ENROLLMENT && !enrollmentAuthorized(now)) {
            (outcome as? VoiceCaptureOutcome.Spoken)?.sample?.erase()
            endSession()
            host.result("Enrollment session expired. Confirm your device authenticator again.")
            return
        }
        if (!issued.isFresh(now)) {
            (outcome as? VoiceCaptureOutcome.Spoken)?.sample?.erase()
            if (operation == Purpose.ENROLLMENT) retryEnrollment("The sample phrase expired.")
            else rejectWorkflow("The voice challenge expired. Start a new request.", countAttempt = false)
            return
        }
        when (outcome) {
            is VoiceCaptureOutcome.Spoken -> {
                if (operation == Purpose.ENROLLMENT) acceptEnrollmentSample(issued, outcome)
                else acceptWorkflow(issued, outcome)
            }
            is VoiceCaptureOutcome.Unclear -> {
                if (operation == Purpose.ENROLLMENT) retryEnrollment(outcome.message)
                else rejectWorkflow(outcome.message)
            }
            is VoiceCaptureOutcome.Unavailable -> {
                endSession()
                host.result(outcome.message)
            }
        }
    }

    private fun acceptEnrollmentSample(issued: IssuedVoiceChallenge, outcome: VoiceCaptureOutcome.Spoken) {
        if (!VoiceWorkflowCommands.matchesEnrollment(issued, outcome.transcript)) {
            outcome.sample.erase()
            retryEnrollment("The spoken phrase did not match.")
            return
        }
        enrollment += outcome.sample
        if (enrollment.size < VoiceSpeakerMatcher.ENROLLMENT_SAMPLES) {
            issueChallenge()
            host.status("Sample accepted. Prepare the next phrase.")
            return
        }
        val template = VoiceSpeakerMatcher.enroll(enrollment)
        if (template == null) {
            endSession()
            host.result("The enrollment samples were inconsistent. Confirm your device authenticator and try again.")
            return
        }
        val saved = try { runCatching { store.save(template) }.isSuccess } finally { template.fill(0f) }
        endSession()
        enrolled = runCatching { store.hasTemplate() }.getOrDefault(false)
        refreshControls()
        if (saved && enrolled) {
            VoiceWorkflowAccess.attempts.reset()
            host.result("Owner voice enrolled. You can prepare a voice request.")
        } else host.result("The encrypted voice template could not be saved. Try enrollment again.")
    }

    private fun acceptWorkflow(issued: IssuedVoiceChallenge, outcome: VoiceCaptureOutcome.Spoken) {
        val request = VoiceWorkflowCommands.parseRequest(issued, outcome.transcript)
        if (request == null || requiredCommand != null && request.spokenCommand != requiredCommand) {
            outcome.sample.erase()
            val message = if (requiredCommand != null) "Say the complete challenge followed by $requiredCommand."
                else "The challenge or workflow command did not match."
            rejectWorkflow(message)
            return
        }
        val template = runCatching { store.load() }.getOrNull()
        if (template == null) {
            outcome.sample.erase()
            endSession()
            host.result("The saved voice template is unavailable. Enroll your voice again using your device authenticator.")
            return
        }
        val accepted = try { VoiceSpeakerMatcher.matches(template, outcome.sample) } finally {
            template.fill(0f)
            outcome.sample.erase()
        }
        if (!accepted) {
            rejectWorkflow("Voice match was uncertain. Try a new challenge.")
            return
        }
        VoiceWorkflowAccess.attempts.reset()
        endSession()
        if (host.runtime.feedback.current?.priority == Priority.DANGER) {
            host.status("The current hazard alert has priority.")
            return
        }
        host.result("Voice workflow matched. ${request.spokenCommand.replaceFirstChar { it.uppercase() }}.", speak = false)
        host.pulse(180L)
        when (val action = request.action) {
            is VoiceWorkflowAction.FillRegistration -> {
                if (action.tool == registrationTool) host.finishRegistrationVerification(action.tool)
                else host.launchVerifiedWorkflow(action.tool, request.spokenCommand)
            }
            is VoiceWorkflowAction.OpenTool -> host.launchVerifiedWorkflow(action.tool, request.spokenCommand)
            is VoiceWorkflowAction.StartMode -> host.launchVerifiedMode(action.mode)
            is VoiceWorkflowAction.Navigate -> host.performVerifiedNavigation(action.action)
            is VoiceWorkflowAction.GuideInstruction -> host.launchVerifiedGuideRequest(action.request)
            VoiceWorkflowAction.PreparePayment -> {
                VoiceWorkflowAccess.grantPaymentPreparation()
                try {
                    host.launchVerifiedWorkflow(AdditionalTool.KIOSK, request.spokenCommand)
                } catch (_: RuntimeException) {
                    VoiceWorkflowAccess.clearPaymentPreparation()
                    host.status("Payment preparation could not open.")
                }
            }
        }
    }

    private fun retryEnrollment(message: String) {
        issueChallenge()
        host.status("$message A new sample phrase is ready.")
    }

    private fun rejectWorkflow(message: String, countAttempt: Boolean = true) {
        VoiceWorkflowAccess.clearPaymentPreparation()
        if (countAttempt) VoiceWorkflowAccess.attempts.failed()
        endSession()
        val wait = VoiceWorkflowAccess.attempts.remainingMillis()
        val retry = if (wait > 0) " Try again in ${(wait + 999) / 1000} seconds."
            else " Prepare a new voice request."
        host.result(message + retry)
    }

    private fun enrollmentAuthorized(now: Long): Boolean =
        now - enrollmentAuthorizedAt in 0L until 300_000L

    private fun endSession() {
        capture.cancel()
        enrollment.forEach { it.erase() }
        enrollment.clear()
        challenge = null
        purpose = null
        enrollmentAuthorizedAt = 0L
        refreshControls()
    }

    private fun refreshControls() {
        val sessionsActive = purpose != null
        enrollmentStatus.text = when {
            !voiceSupported -> "Voice matching unavailable"
            enrolled -> "Owner voice enrolled"
            else -> "Owner voice not enrolled"
        }
        enrollButton.text = if (enrolled) "Replace owner voice" else "Enroll owner voice"
        ui.styleButton(enrollButton, !enrolled)
        enrollButton.isEnabled = !sessionsActive
        workflowButton.isEnabled = enrolled && !sessionsActive
        eraseButton.isEnabled = enrolled && !sessionsActive
        workflowButton.visibility = if (enrolled) View.VISIBLE else View.GONE
        eraseButton.visibility = if (enrolled) View.VISIBLE else View.GONE
        promptCard.visibility = if (sessionsActive) View.VISIBLE else View.GONE
        hearPhrase.isEnabled = challenge != null && !capture.running
        recordButton.isEnabled = challenge != null && !capture.running
        recordButton.text = if (capture.running) "Recording phrase…" else "Record the phrase"
        hearCommands.isEnabled = !capture.running
    }
}
