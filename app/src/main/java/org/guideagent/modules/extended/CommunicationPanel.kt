package org.guideagent.modules.extended

import android.Manifest
import android.app.AlertDialog
import android.graphics.Rect
import android.text.InputFilter
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import org.guideagent.modules.sign.LearnedSign
import org.guideagent.modules.sign.SIGN_MAX_EXAMPLES
import org.guideagent.modules.sign.SIGN_MAX_LABEL
import org.guideagent.modules.sign.SIGN_MAX_PHRASES
import org.guideagent.modules.sign.SIGN_MIN_EXAMPLES
import org.guideagent.modules.sign.SignClip
import org.guideagent.modules.sign.SignTemplateStore
import org.guideagent.modules.sign.compatibleSignExample
import org.guideagent.modules.sign.matchLearnedSign
import org.guideagent.modules.sign.validSignLabel
import org.guideagent.ui.ToolActivity
import org.guideagent.ui.LiveCaptionsPanel

internal fun buildCommunicationPanel(host: ToolActivity): LinearLayout = CommunicationPanel(host).view

private class CommunicationPanel(private val host: ToolActivity) {
    private enum class Recording { TEACH, RECOGNIZE }

    private val ui = host.ui
    val view = ui.column()
    private val store = SignTemplateStore(host)
    private var learned: List<LearnedSign>? = null
    private val examples = mutableListOf<SignClip>()
    private var recording: Recording? = null
    private var processing = false
    private var matched: String? = null
    private var captionsRunning = false

    private val preview = ImageView(host).apply {
        scaleType = ImageView.ScaleType.FIT_CENTER
        background = ui.surface(ui.neutral, ui.border)
        contentDescription = "Front camera preview during sign capture"
    }
    private val cameraStatus = ui.label("Camera off.", 18, ui.secondary)
    private val cancelCamera: Button = ui.button("Cancel sign capture", false) {
        capture.cancel()
        host.status("Sign capture cancelled.")
    }
    private val phrase = textField(host, "Enter the meaning of this sign").apply {
        filters = arrayOf(InputFilter.LengthFilter(SIGN_MAX_LABEL))
        imeOptions = EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or EditorInfo.IME_ACTION_DONE
        isSaveEnabled = false
    }
    private val trainingStatus = ui.label("", 18, ui.secondary)
    private val teachButton = ui.button("Capture example", true) { startRecording(Recording.TEACH) }
    private val recognizeButton = ui.button("Recognize a learned sign", true) { startRecording(Recording.RECOGNIZE) }
    private val discardButton = ui.button("Discard examples", false) {
        examples.clear()
        showExamples()
        updateControls()
    }
    private val saveButton = ui.button("Save taught phrase", true, ::savePhrase)
    private val matchLabel = ui.label("No sign captured.", 20, ui.primary)
    private val speakMatch = ui.button("Speak matched phrase", false) {
        stopCaptions()
        matched?.let(host::speak)
    }
    private val learnedList = ui.column()
    private val deleteButtons = mutableListOf<Button>()
    private val incoming = ui.label("No spoken caption yet.", 20, ui.primary).apply {
        setTextIsSelectable(true)
    }
    private val outgoing = textField(host, "Type a message to say aloud", multiline = true).apply {
        filters = arrayOf(InputFilter.LengthFilter(1_000))
        isSaveEnabled = false
    }
    private val listenButton = ui.button("Listen to a short spoken message", true) {
        host.clearResult()
        host.listenTranscript { transcript ->
            incoming.text = transcript
            host.result(transcript, speak = false)
        }
    }
    private val captions = LiveCaptionsPanel(ui, ::toggleCaptions)
    private val speakTyped = ui.button("Speak typed message", true) {
        val message = outgoing.text.toString().trim()
        if (message.isBlank()) host.status("Enter a message to speak.") else {
            stopCaptions()
            host.speak(message)
        }
    }
    private val capture: SignClipCapture = SignClipCapture(host, preview, { cameraStatus.text = it }) { busy ->
        if (!busy) {
            recording = null
            cameraStatus.text = "Camera off."
        }
        updateControls()
    }

    init {
        ui.addBlock(view, ui.card(ui.blue, ui.divider).apply {
            addView(ui.label("Signs to text", 23, ui.primary, true))
            addView(ui.label("Teach your own short sign phrases. Use one signer at a time with the upper body and hands in view. Camera capture begins after a short preparation prompt.", 18, ui.primary))
            addView(preview, LinearLayout.LayoutParams(-1, ui.dp(260)))
            addView(cameraStatus)
            addView(cancelCamera)
            addView(recognizeButton)
            addView(matchLabel)
            addView(speakMatch)
        })
        ui.addBlock(view, ui.card().apply {
            addView(ui.label("Teach a sign phrase", 23, ui.primary, true))
            addView(ui.label("Capture two or three consistent examples, then save up to $SIGN_MAX_PHRASES phrases on this phone. Saved templates contain normalized hand and body landmarks. Long conversations, facial grammar and unfamiliar signs require other communication methods.", 18, ui.primary))
            addView(phrase)
            addView(trainingStatus)
            addView(teachButton)
            addView(discardButton)
            addView(saveButton)
            ui.addBlock(this, ui.label("Recently taught phrases", 20, ui.primary, true))
            addView(learnedList)
        })
        ui.addBlock(view, ui.card().apply {
            addView(ui.label("Two-way conversation", 23, ui.primary, true))
            addView(ui.label("The other person can speak a short message for an ElevenLabs caption. Voice input requires a connection and sends the spoken audio for transcription.", 17, ui.secondary))
            addView(listenButton)
            addView(incoming)
            addView(captions.view)
            addView(outgoing)
            addView(speakTyped)
        })
        refreshLearned()
        showExamples()
        updateControls()
        host.addCleanup {
            capture.cancel()
            stopCaptions()
            recording = null
            updateControls()
        }
    }

    private fun toggleCaptions() {
        if (captionsRunning) {
            stopCaptions()
            return
        }
        if (recording != null || processing) return
        host.withPermission(Manifest.permission.RECORD_AUDIO) {
            if (recording != null || processing) return@withPermission
            captionsRunning = true
            captions.setPartial("")
            captions.active(true, "Connecting to ElevenLabs…")
            updateControls()
            host.startLiveTranscription(
                onStatus = { captions.active(true, it) },
                partial = captions::setPartial,
                committed = captions::commit,
                failure = { stopCaptions(it) }
            )
        }
    }

    private fun stopCaptions(message: String = "Captions stopped.") {
        if (!captionsRunning) return
        captionsRunning = false
        host.stopListening()
        captions.active(false, message)
        updateControls()
    }

    private fun startRecording(kind: Recording) {
        if (capture.running) {
            capture.cancel()
            host.status("Sign capture cancelled.")
            return
        }
        if (processing || captionsRunning) return
        if (kind == Recording.TEACH) {
            if (!validSignLabel(phrase.text.toString())) {
                host.status("Enter the meaning of this sign before capturing an example.")
                return
            }
            if (examples.size >= SIGN_MAX_EXAMPLES) return
        } else if (learned?.isNotEmpty() != true) {
            host.status("Teach a sign phrase first.")
            return
        }
        host.withPermission(Manifest.permission.CAMERA) {
            if (capture.running || processing) return@withPermission
            host.clearResult()
            host.runtime.cancelAssistantSpeech()
            if (kind == Recording.RECOGNIZE) {
                matched = null
                matchLabel.text = "Waiting for the signing capture…"
            }
            recording = kind
            cameraStatus.text = "Opening front camera…"
            capture.start { result ->
                when (result) {
                    is SignCaptureResult.Failure -> {
                        if (kind == Recording.RECOGNIZE) matchLabel.text = result.message
                        else showExamples(result.message)
                        host.result(result.message, speak = false)
                        updateControls()
                    }
                    is SignCaptureResult.Captured -> if (kind == Recording.TEACH) {
                        acceptExample(result.clip)
                    } else {
                        recognize(result.clip)
                    }
                }
            }
            preview.requestRectangleOnScreen(Rect(0, 0, preview.width, preview.height), false)
        }
    }

    private fun acceptExample(clip: SignClip) {
        val message = if (compatibleSignExample(examples, clip)) {
            examples += clip
            if (examples.size >= SIGN_MIN_EXAMPLES) "Examples ready. Save the phrase or capture one more."
            else "First example captured. Repeat the same sign."
        } else "This capture differed from your previous example. Try the same sign again."
        showExamples(message)
        host.result(message, speak = false)
        updateControls()
    }

    private fun recognize(clip: SignClip) {
        val known = learned.orEmpty()
        processing = true
        updateControls()
        host.status("Comparing your sign with learned phrases…")
        Thread({
            val match = runCatching { matchLearnedSign(clip, known) }.getOrNull()
            host.runOnUiThread {
                if (host.isDestroyed || host.isFinishing) return@runOnUiThread
                processing = false
                matched = match?.sign?.label
                val message = matched?.let { "Matched learned phrase\n$it" }
                    ?: "No confident learned phrase matched. Try again with a clear, taught sign."
                matchLabel.text = message
                host.result(message, speak = false)
                updateControls()
            }
        }, "GuideSignMatch").start()
    }

    private fun savePhrase() {
        if (processing || capture.running || examples.size < SIGN_MIN_EXAMPLES) return
        val label = phrase.text.toString().trim()
        val captured = examples.toList()
        processing = true
        updateControls()
        host.status("Checking and saving sign examples…")
        Thread({
            val error = store.save(label, captured)
            host.runOnUiThread {
                if (host.isDestroyed || host.isFinishing) return@runOnUiThread
                processing = false
                if (error == null) {
                    examples.clear()
                    phrase.text.clear()
                    refreshLearned()
                    showExamples()
                    host.result("Saved taught phrase $label.", speak = false)
                } else {
                    showExamples(error)
                    host.status(error)
                }
                updateControls()
            }
        }, "GuideSignSave").start()
    }

    private fun showExamples(detail: String? = null) {
        val count = "${examples.size} examples captured. At least $SIGN_MIN_EXAMPLES are needed."
        trainingStatus.text = if (detail == null) count else "$count\n$detail"
    }

    private fun refreshLearned() {
        learned = store.load()
        learnedList.removeAllViews()
        deleteButtons.clear()
        val signs = learned
        if (signs == null) {
            learnedList.addView(ui.label("Saved sign templates could not be read.", 17, ui.warning))
            return
        }
        if (signs.isEmpty()) learnedList.addView(ui.label("No phrases taught yet.", 17, ui.secondary))
        signs.forEach { sign ->
            learnedList.addView(ui.label("${sign.label} · ${sign.examples.size} examples", 18, ui.primary))
            val delete = ui.button("Delete ${sign.label}", false) {
                AlertDialog.Builder(host).setTitle("Delete ${sign.label}?")
                    .setMessage("Its stored landmark examples will be removed.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Delete") { _, _ ->
                        if (store.delete(sign.id)) {
                            refreshLearned()
                            if (matched == sign.label) {
                                matched = null
                                matchLabel.text = "The matched phrase was deleted."
                            }
                            host.status("Taught phrase removed.")
                            updateControls()
                        } else host.status("The taught phrase could not be deleted.")
                    }.show()
            }
            deleteButtons += delete
            learnedList.addView(delete)
        }
    }

    private fun updateControls() {
        val idle = recording == null && !processing && !captionsRunning
        cancelCamera.visibility = if (recording != null) View.VISIBLE else View.GONE
        teachButton.text = if (recording == Recording.TEACH) "Cancel example capture"
            else "Capture example ${minOf(examples.size + 1, SIGN_MAX_EXAMPLES)}"
        teachButton.isEnabled = recording == Recording.TEACH ||
            idle && examples.size < SIGN_MAX_EXAMPLES && (learned?.size ?: SIGN_MAX_PHRASES) < SIGN_MAX_PHRASES
        recognizeButton.text = if (recording == Recording.RECOGNIZE) "Cancel recognition" else "Recognize a learned sign"
        recognizeButton.isEnabled = recording == Recording.RECOGNIZE || idle && learned?.isNotEmpty() == true
        phrase.isEnabled = idle
        discardButton.isEnabled = idle && examples.isNotEmpty()
        saveButton.isEnabled = idle && examples.size >= SIGN_MIN_EXAMPLES
        speakMatch.isEnabled = (idle || captionsRunning) && matched != null
        listenButton.isEnabled = idle
        captions.setEnabled(idle || captionsRunning)
        speakTyped.isEnabled = idle || captionsRunning
        deleteButtons.forEach { it.isEnabled = idle }
    }
}
