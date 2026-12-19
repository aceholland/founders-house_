package org.guideagent.modules.extended

import android.content.Context
import android.Manifest
import android.text.InputType
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityManager
import android.view.inputmethod.EditorInfo
import org.guideagent.modules.registrationhandoff.RegistrationHandoff
import org.guideagent.ui.ToolActivity

internal fun buildRegistrationPanel(host: ToolActivity, hospital: Boolean): View =
    RegistrationPanel(host, RegistrationDraft(hospital)).view

private class RegistrationPanel(private val host: ToolActivity, private val draft: RegistrationDraft) {
    private val ui = host.ui
    val view = ui.card().apply {
        isSaveFromParentEnabled = false
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
    }
    private val accessibility = host.getSystemService(Context.ACCESSIBILITY_SERVICE) as AccessibilityManager
    private var initialVoicePrompt = false
    private var unfinishedInput: String? = null

    init {
        host.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        RegistrationHandoff.cancel()
        host.addCleanup {
            if (host.isFinishing) {
                host.stopSpokenInterview()
                RegistrationHandoff.cancel()
                draft.cancel()
                view.removeAllViews()
            } else if (draft.interviewing) {
                pauseInterview("Voice interview paused. Start it again when ready.", speak = false)
            }
        }
        render()
    }

    private fun render(entryStatus: String? = null, speak: Boolean = true) {
        host.stopListening()
        view.removeAllViews()
        when (draft.page) {
            RegistrationDraft.Page.ENTRY -> question(entryStatus, speak)
            RegistrationDraft.Page.REVIEW -> review()
            RegistrationDraft.Page.PICK_FILE -> host.status("Choose where to save the reviewed draft.")
            RegistrationDraft.Page.WRITE_FILE -> host.status("Saving your reviewed copy.")
            RegistrationDraft.Page.CANCELLED -> Unit
        }
    }

    private fun question(entryStatus: String?, speak: Boolean) {
        val key = draft.field
        val token = draft.revision
        val label = key.label(draft.hospital)
        val step = "Question ${key.ordinal + 1} of ${RegistrationField.entries.size}"
        val prompt = if (key.required) label else "$label (optional)"
        val heading = ui.label(prompt, 23, ui.primary, true)
        view.addView(ui.label(step, 17, ui.secondary))
        view.addView(heading)
        if (key == RegistrationField.ORGANIZATION) view.addView(ui.label(
            "Answers stay in this draft until you choose what to do with them at review. Closing the form clears the draft.",
            17, ui.secondary))
        if (draft.interviewing) {
            runInterviewTurn(key, token)
            return
        }
        val input = textField(host, label).apply {
            id = View.generateViewId()
            contentDescription = null
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            isSingleLine = true
            inputType = when (key) {
                RegistrationField.PHONE -> InputType.TYPE_CLASS_PHONE
                RegistrationField.EMAIL -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
                else -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS
            }
            imeOptions = EditorInfo.IME_ACTION_NEXT or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
            setText(unfinishedInput ?: draft.answer(key))
            setSelection(length())
        }
        heading.labelFor = input.id
        view.addView(input)
        fun advance(value: String) {
            if (token != draft.revision) return
            val error = draft.advance(value)
            if (error == null) {
                unfinishedInput = null
                render()
            } else {
                input.error = error
                input.requestFocus()
                host.status(error)
            }
        }
        input.setOnEditorActionListener { _, action, _ ->
            if (action != EditorInfo.IME_ACTION_NEXT) false else {
                advance(input.text.toString())
                true
            }
        }
        view.addView(ui.button(if (draft.willReviewNext) "Review answers" else "Continue", true) { advance(input.text.toString()) })
        val interview = ui.button("Start voice interview", false) {
            host.withPermission(Manifest.permission.RECORD_AUDIO) {
                if (draft.revision == token && draft.startInterview()) {
                    unfinishedInput = input.text.toString()
                    initialVoicePrompt = true
                    host.runtime.cancelAssistantSpeech()
                    render()
                }
            }
        }
        view.addView(interview)
        if (key == RegistrationField.ORGANIZATION && token == 0L) {
            host.onVoiceLaunch("register at a hospital", "register at the hospital", "check me in at the hospital",
                "start hospital registration", "fill hospital form", "fill out a hospital form", "register a patient",
                "start client registration", "register a client", "register a new client", "fill client form",
                "fill out a client form", "अस्पताल में पंजीकरण", "ग्राहक पंजीकरण") {
                interview.performClick()
            }
        }
        view.addView(ui.button("Dictate answer and continue", false) {
            host.runtime.cancelAssistantSpeech()
            host.listenTranscript { transcript ->
                if (token == draft.revision && draft.page == RegistrationDraft.Page.ENTRY) {
                    val answer = spokenValue(key, transcript)
                    input.setText(answer)
                    input.setSelection(input.length())
                    advance(answer)
                }
            }
        })
        if (!key.required) view.addView(ui.button("Skip $label", false) { advance("") })
        if (draft.canGoBack) view.addView(ui.button("Back without changes", false) {
            unfinishedInput = null
            draft.back()
            render()
        })
        view.addView(ui.button("Discard draft", false, ::discard))
        val message = entryStatus ?: "$step. $prompt"
        if (speak) announce(message) else host.status(message)
    }

    private fun runInterviewTurn(key: RegistrationField, token: Long) {
        val question = when (key) {
            RegistrationField.ORGANIZATION -> if (draft.hospital) "Which hospital or clinic?" else "Which client or organization?"
            RegistrationField.NAME -> if (draft.hospital) "What is the patient's name?" else "What full name should appear on the form?"
            RegistrationField.SERVICE -> if (draft.hospital) "Which department?" else "What service are you requesting?"
            RegistrationField.PHONE -> "What callback number should appear on the form?"
            RegistrationField.EMAIL -> "What email address should appear on the form?"
        }
        val prompt = buildString {
            if (initialVoicePrompt) append("I'll ask one question at a time and stop for review. Say pause to stop the interview. ")
            append(question)
            if (!key.required) append(" You can say skip.")
        }
        initialVoicePrompt = false
        view.addView(ui.label(prompt, 18, ui.primary))
        view.addView(ui.button("Pause voice interview", true) {
            pauseInterview("Voice interview paused. You can type or continue by voice.")
        })
        view.addView(ui.button("Discard draft", false, ::discard))
        host.speakThenListen(prompt, onFailure = { message ->
            if (draft.awaitingVoice(token)) pauseInterview(message)
        }, onAnswer = { answer ->
            if (draft.awaitingVoice(token)) {
                val problem = draft.acceptSpokenAnswer(token, answer)
                if (problem == null) unfinishedInput = null
                if (!draft.interviewing) host.stopSpokenInterview()
                render(entryStatus = problem)
            }
        })
    }

    private fun pauseInterview(message: String, speak: Boolean = true) {
        draft.pauseInterview()
        host.stopSpokenInterview()
        render(entryStatus = message, speak = speak)
    }

    private fun review() {
        val reviewed = draft.review() ?: return
        val revision = draft.revision
        view.addView(ui.label("Review registration details", 23, ui.primary, true))
        view.addView(ui.label("Check each answer. Only the receiving organization can confirm registration.", 17, ui.secondary))
        for (key in RegistrationField.entries) {
            val label = key.label(draft.hospital)
            view.addView(ui.label("$label: ${draft.answer(key).ifEmpty { "Not provided" }}", 19, ui.primary))
            view.addView(ui.button("Edit $label", false) {
                RegistrationHandoff.cancel()
                draft.edit(key)
                render()
            })
        }
        view.addView(ui.button("Read reviewed details aloud", false) { host.speak(reviewed.text) })
        view.addView(ui.button("Fill a provider app", true) {
            if (draft.revision != revision || !RegistrationHandoff.prepare(host)) return@button
            host.verifyRegistrationHandoff(draft.hospital) { deadline ->
                if (draft.page == RegistrationDraft.Page.REVIEW && draft.revision == revision) {
                    RegistrationHandoff.offer(host, reviewed.fullName, reviewed.phone, reviewed.email, deadline)
                }
            }
        })
        view.addView(ui.label(
            "The provider app can request the reviewed name and contact details. Check its fields and submit there. For a desk or kiosk you can save a plain-text copy to show staff.",
            17, ui.secondary))
        view.addView(ui.button(if (draft.copySaved) "Reviewed copy saved" else "Save reviewed copy", false) {
            saveCopy(reviewed.text)
        }.apply { isEnabled = !draft.copySaved })
        view.addView(ui.button("Close and clear draft", false, ::discard))
        announce(if (draft.copySaved) "Your reviewed copy was saved." else "Review your registration details.")
    }

    private fun announce(message: String) {
        host.status(message)
        if (!accessibility.isTouchExplorationEnabled) host.runtime.announceAssistant(message)
    }

    private fun saveCopy(text: String) {
        val token = draft.beginCopy() ?: return
        render()
        val fileName = if (draft.hospital) "hospital-registration-draft.txt" else "client-registration-draft.txt"
        host.createDocument("text/plain", fileName, onCancel = {
            draft.finishCopy(token, false)
            render()
            host.status("Choose Save reviewed copy to try again.")
        }) { uri ->
            if (!draft.startWrite(token)) return@createDocument
            render()
            Thread({
                val saved = runCatching {
                    requireNotNull(host.contentResolver.openOutputStream(uri, "wt")).use {
                        it.write(text.toByteArray(Charsets.UTF_8))
                    }
                }.isSuccess
                host.runOnUiThread {
                    if (!host.isDestroyed && !host.isFinishing && draft.revision == token) {
                        draft.finishCopy(token, saved)
                        render()
                        if (!saved) host.status("The copy could not be saved. Check the selected file before retrying.")
                    }
                }
            }, "GuideAgent-registration-export").start()
        }
    }

    private fun discard() {
        RegistrationHandoff.cancel()
        draft.cancel()
        unfinishedInput = null
        host.stopSpokenInterview()
        host.stopListening()
        host.runtime.cancelAssistantSpeech()
        view.removeAllViews()
        host.finish()
    }
}
