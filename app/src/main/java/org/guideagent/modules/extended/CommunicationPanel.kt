package org.guideagent.modules.extended

import android.Manifest
import android.app.AlertDialog
import android.graphics.Rect
import android.text.InputFilter
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.Spinner
import org.guideagent.modules.sign.CLINIC_SIGN_PROMPTS
import org.guideagent.modules.sign.LearnedSign
import org.guideagent.modules.sign.ReferenceSignLibrary
import org.guideagent.modules.sign.ReferenceSignTemplates
import org.guideagent.modules.sign.SignRecognitionSource
import org.guideagent.modules.sign.SIGN_MAX_EXAMPLES
import org.guideagent.modules.sign.SIGN_MAX_LABEL
import org.guideagent.modules.sign.SIGN_MAX_PHRASES
import org.guideagent.modules.sign.SIGN_MIN_EXAMPLES
import org.guideagent.modules.sign.SignClip
import org.guideagent.modules.sign.SignTemplateStore
import org.guideagent.modules.sign.compatibleSignExample
import org.guideagent.modules.sign.matchSignVocabulary
import org.guideagent.modules.sign.signLabelKey
import org.guideagent.modules.sign.validSignLabel
import org.guideagent.ui.ToolActivity
import org.guideagent.ui.LiveCaptionsPanel

internal fun buildCommunicationPanel(host: ToolActivity): LinearLayout = CommunicationPanel(host).view

private class CommunicationPanel(private val host: ToolActivity) {
    private enum class Recording { TEACH, RECOGNIZE }

    private val ui = host.ui
    val view = ui.column()
    private val store = SignTemplateStore(host)
    private val references = ReferenceSignLibrary.captionIndex(ReferenceSignLibrary.load(host))
    private val referenceTemplates = ReferenceSignTemplates.load(host)
    private val referenceKeys = referenceTemplates.map { signLabelKey(it.label) }.toSet()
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
    private val lessonStatus = ui.label("", 17, ui.secondary)
    private val referenceVideo = LocalMediaView(host).apply {
        contentDescription = "Labelled INCLUDE sign reference"
        setMuted(true)
        visibility = View.GONE
    }
    private val lessonPicker = Spinner(host, Spinner.MODE_DROPDOWN).apply {
        contentDescription = "Clinic communication teaching prompts"
        minimumHeight = ui.dp(56)
        adapter = ArrayAdapter(host, android.R.layout.simple_spinner_item,
            listOf("Choose a teaching prompt") + CLINIC_SIGN_PROMPTS).apply {
            setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        }
        onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, selected: View?, position: Int, id: Long) {
                if (position == 0) return
                val prompt = CLINIC_SIGN_PROMPTS[position - 1]
                if (examples.isNotEmpty() && signLabelKey(prompt) != signLabelKey(phrase.text.toString())) {
                    host.status("Save or discard the captured examples before choosing a new prompt.")
                    setSelection(0)
                    return
                }
                referenceVideo.clear()
                referenceVideo.visibility = View.GONE
                phrase.setText(prompt)
                lessonStatus.text = when (signLabelKey(prompt)) {
                    in referenceKeys -> "A labelled ISL reference and a recognition template are available."
                    in references -> "A labelled ISL reference video is available. Teach examples to add recognition."
                    else -> "Ask a fluent signer to demonstrate this phrase before teaching it."
                }
            }
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }
    }
    private val watchReference = ui.button("Watch reference for this label", false) {
        val reference = references[signLabelKey(phrase.text.toString())]
        referenceVideo.clear()
        if (reference == null) {
            referenceVideo.visibility = View.GONE
            lessonStatus.text = "No licensed reference for this label. Ask a fluent signer to demonstrate it."
        } else {
            host.stopListening()
            referenceVideo.visibility = View.VISIBLE
            lessonStatus.text = "INCLUDE reference for ${reference.label}"
            referenceVideo.loadAsset(reference.assetPath, onError = {
                lessonStatus.text = "The reference video could not be played."
            })
        }
    }
    private val teachButton = ui.button("Capture example", true) { startRecording(Recording.TEACH) }
    private val recognizeButton = ui.button("Recognize a sign", true) { startRecording(Recording.RECOGNIZE) }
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
        referenceVideo.clear()
        referenceVideo.visibility = View.GONE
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
            addView(ui.label("Recognize a taught phrase or an available INCLUDE reference sign. Use one signer with the upper body and both hands in view. Camera capture begins after a short preparation prompt.", 18, ui.primary))
            if (referenceTemplates.isNotEmpty()) {
                addView(ui.label("INCLUDE reference recognition · ${referenceTemplates.size} labels, ${referenceTemplates.sumOf { it.examples.size }} recordings", 18, ui.primary, true))
                addView(ui.label(referenceTemplates.joinToString(", ") {
                    if (it.examples.size > 1) "${it.label} (${it.examples.size})" else it.label
                }, 16, ui.secondary))
                addView(ui.label("Reference matching uses isolated recorded signs. Regional variation and unclear captures may be declined. Capture personal examples to improve matching for your signer.", 16, ui.secondary))
            } else if (references.isNotEmpty()) {
                addView(ui.label("Reference videos are available. Teach personal examples to recognize a sign.", 16, ui.secondary))
            }
            addView(preview, LinearLayout.LayoutParams(-1, ui.dp(260)))
            addView(cameraStatus)
            addView(cancelCamera)
            addView(recognizeButton)
            addView(matchLabel)
            addView(speakMatch)
        })
        ui.addBlock(view, ui.card().apply {
            addView(ui.label("Teach a sign phrase", 23, ui.primary, true))
            addView(ui.label("Capture two or three consistent examples, then save up to $SIGN_MAX_PHRASES phrases on this phone. Saved templates contain normalized hand and body landmarks. Teach actual signs with a fluent signer.", 18, ui.primary))
            addView(ui.label("Clinic communication lessons", 20, ui.primary, true))
            addView(ui.label("Choose a useful communication meaning to practice. Prompts become recognizable only after you teach the sign. Available labelled reference videos can help you practise.", 17, ui.secondary))
            addView(lessonPicker)
            addView(watchReference)
            addView(lessonStatus)
            addView(referenceVideo, LinearLayout.LayoutParams(-1, ui.dp(230)))
            if (references.isNotEmpty()) addView(ui.label(ReferenceSignLibrary.CREDIT, 14, ui.secondary))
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
            referenceVideo.clear()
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
            referenceVideo.clear()
            referenceVideo.visibility = View.GONE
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
        } else if (learned?.isNotEmpty() != true && referenceTemplates.isEmpty()) {
            host.status("Teach a sign phrase first.")
            return
        }
        host.withPermission(Manifest.permission.CAMERA) {
            if (capture.running || processing) return@withPermission
            host.clearResult()
            referenceVideo.clear()
            referenceVideo.visibility = View.GONE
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
        host.status("Comparing your sign with taught and reference phrases…")
        Thread({
            val match = runCatching { matchSignVocabulary(clip, known, referenceTemplates) }.getOrNull()
            host.runOnUiThread {
                if (host.isDestroyed || host.isFinishing) return@runOnUiThread
                processing = false
                matched = match?.label
                val message = when (match?.source) {
                    SignRecognitionSource.PERSONAL -> "Matched taught phrase\n${match.label}"
                    SignRecognitionSource.INCLUDE -> "Matched INCLUDE reference\n${match.label}\nReview before speaking."
                    null -> "No confident sign matched. Try again with a clear, taught or reference sign."
                }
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
                    lessonPicker.setSelection(0)
                    lessonStatus.text = ""
                    referenceVideo.clear()
                    referenceVideo.visibility = View.GONE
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
        recognizeButton.text = if (recording == Recording.RECOGNIZE) "Cancel recognition" else "Recognize a sign"
        recognizeButton.isEnabled = recording == Recording.RECOGNIZE ||
            idle && (learned?.isNotEmpty() == true || referenceTemplates.isNotEmpty())
        phrase.isEnabled = idle
        lessonPicker.isEnabled = idle
        watchReference.isEnabled = idle
        discardButton.isEnabled = idle && examples.isNotEmpty()
        saveButton.isEnabled = idle && examples.size >= SIGN_MIN_EXAMPLES
        speakMatch.isEnabled = (idle || captionsRunning) && matched != null
        listenButton.isEnabled = idle
        captions.setEnabled(idle || captionsRunning)
        speakTyped.isEnabled = idle || captionsRunning
        deleteButtons.forEach { it.isEnabled = idle }
    }
}
