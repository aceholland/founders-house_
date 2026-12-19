package org.guideagent.modules.extended

import android.Manifest
import android.app.AlertDialog
import android.text.InputFilter
import android.text.InputType
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import org.guideagent.assistant.AssistantCommands
import org.guideagent.core.Priority
import org.guideagent.modules.sound.LearnedSoundStore
import org.guideagent.modules.sound.MAX_NAME_LENGTH
import org.guideagent.modules.sound.MAX_SOUND_LABEL_LENGTH
import org.guideagent.modules.sound.NamePhrase
import org.guideagent.modules.sound.OnDeviceNameListener
import org.guideagent.modules.sound.SOUND_EXAMPLE_COUNT
import org.guideagent.modules.sound.SoundCaptureResult
import org.guideagent.modules.sound.SoundFeature
import org.guideagent.modules.sound.SoundModule
import org.guideagent.modules.sound.compatibleSoundExample
import org.guideagent.ui.ToolActivity
import java.text.DateFormat
import java.util.Date

internal fun buildSoundPanel(host: ToolActivity): LinearLayout = SoundPanel(host).view

private class SoundPanel(private val host: ToolActivity) {
    private enum class Operation { IDLE, MONITORING, COMBINED, CAPTURING, NAME, STOPPING }

    private val ui = host.ui
    val view = ui.column()
    private val store = LearnedSoundStore(host)
    private val examples = mutableListOf<SoundFeature>()
    private var operation = Operation.IDLE
    private var sound: SoundModule? = null

    private val monitorButton = ui.button("Start sound monitoring", true, ::toggleMonitoring)
    private val soundLabel = field("Washing machine chime", MAX_SOUND_LABEL_LENGTH)
    private val warning = ui.checkBox("Give this sound warning priority", false)
    private val captureProgress = ui.label("", 18, ui.primary)
    private val captureButton = ui.button("Capture example", true, ::toggleCapture)
    private val discardButton = ui.button("Discard examples", false) {
        examples.clear()
        showProgress()
        updateControls()
    }
    private val saveButton = ui.button("Save learned sound", true, ::saveSound)
    private val savedList = ui.column()
    private val savedButtons = mutableListOf<Button>()

    private val nameField = field("Your name or short phrase", MAX_NAME_LENGTH)
    private val nameStatus = ui.label("Name listening is off.", 17, ui.secondary)
    private val nameResult = ui.label("", 18, ui.primary)
    private val nameListener = OnDeviceNameListener(host, host.runtime,
        status = { message ->
            if (nameStatus.text.toString() != message) nameStatus.text = message
            host.status(message)
        },
        heard = {
            nameResult.text = "Last match at ${DateFormat.getTimeInstance(DateFormat.SHORT).format(Date())}"
        },
        ended = { message ->
            operation = Operation.IDLE
            nameStatus.text = message
            host.status(message)
            updateControls()
        })
    private val nameButton = ui.button("Start name listening", true, ::toggleName)
    private val combinedButton = ui.button("Listen for sounds and an English wake phrase", false) {
        if (!VoiceModels.isSupported(host)) {
            host.status(VoiceModels.UNSUPPORTED_MESSAGE)
            return@button
        }
        if (operation == Operation.COMBINED) {
            stopSound("Sound and name monitoring stopped.")
            return@button
        }
        val phrase = NamePhrase.from(nameField.text.toString())
        if (phrase == null) host.status("Enter a name or short English phrase, such as hark.")
        else if (operation == Operation.IDLE) host.withPermission(Manifest.permission.RECORD_AUDIO) {
            if (operation == Operation.IDLE) {
                host.runtime.cancelAssistantSpeech()
                operation = Operation.COMBINED
                nameStatus.text = "Preparing English phrase detection…"
                updateControls()
                soundModule().startWithWakeWord(phrase)
            }
        }
    }

    init {
        ui.addBlock(view, ui.card(ui.blue, ui.divider).apply {
            addView(ui.label("Environmental monitoring", 23, ui.primary, true))
            addView(ui.label("Receive alerts for sirens, horns, alarms, doorbells, knocks and your saved sounds while this screen is open.", 18, ui.primary))
            addView(monitorButton)
        })
        val training = ui.card().apply {
            addView(ui.label("Teach a personal sound", 23, ui.primary, true))
            addView(ui.label("Stop monitoring to capture the same repeatable sound three times. Wait for the listening prompt before making it. Choose a quiet setting and avoid nearby speech. Only derived sound features and your label are saved.", 18, ui.primary))
            addView(ui.label("Sound label", 18, ui.primary).apply { labelFor = soundLabel.id })
            addView(soundLabel)
            addView(warning)
            addView(captureProgress)
            addView(captureButton)
            addView(discardButton)
            addView(saveButton)
            ui.addBlock(this, ui.label("Saved sounds", 20, ui.primary, true))
            addView(savedList)
        }
        val request = AssistantCommands.normalize(host.intent.getStringExtra(ToolActivity.EXTRA_REQUEST).orEmpty())
        host.addOptions(view, "name notifications", ui.card().apply {
            addView(ui.label("Name notifications", 23, ui.primary, true))
            val bundled = VoiceModels.isSupported(host)
            val system = nameListener.isAvailable()
            if (!bundled && !system) {
                addView(ui.label("Name listening is unavailable here. You can still monitor environmental sounds or teach a personal sound.", 17, ui.secondary))
                return@apply
            }
            addView(nameField)
            addView(nameStatus)
            addView(nameResult)
            if (bundled) addView(combinedButton)
            if (system) {
                addView(nameButton)
                addView(ui.label("Name listening uses your Android speech language for up to five minutes.", 16, ui.secondary))
            }
        }, open = request in setOf("listen for my name", "name alerts", "name recognition"),
            canClose = { operation != Operation.NAME && operation != Operation.COMBINED })
        host.addOptions(view, "personal sound training", training,
            open = request in setOf("train sound", "learn a sound"),
            canClose = { operation != Operation.CAPTURING })
        showProgress()
        refreshSaved()
        updateControls()
        host.addCleanup(::pause)
    }

    private fun field(example: String, maximum: Int) = EditText(host).apply {
        id = View.generateViewId()
        setSingleLine(true)
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        imeOptions = EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or EditorInfo.IME_ACTION_DONE
        isSaveEnabled = false
        filters = arrayOf(InputFilter.LengthFilter(maximum))
        textSize = 18f
        hint = example
        setTextColor(ui.primary)
        setHintTextColor(ui.secondary)
        minimumHeight = ui.dp(56)
        setPadding(ui.dp(13), ui.dp(10), ui.dp(13), ui.dp(10))
        background = ui.surface(ui.neutral, ui.border, radius = 16)
        layoutParams = LinearLayout.LayoutParams(-1, -2)
    }

    private fun soundModule(): SoundModule = sound ?: SoundModule(host, host.runtime,
        status = { message ->
            host.status(message)
            if (operation == Operation.COMBINED) nameStatus.text = message
            if (operation == Operation.CAPTURING) showProgress(message)
        },
        ended = {
            if (operation == Operation.MONITORING || operation == Operation.COMBINED) {
                if (operation == Operation.COMBINED) nameStatus.text = "Name listening stopped."
                sound?.stop()
                operation = Operation.IDLE
                updateControls()
            }
        }).also { sound = it }

    private fun toggleMonitoring() {
        if (operation == Operation.MONITORING || operation == Operation.COMBINED) {
            stopSound("Sound monitoring stopped.")
        } else if (operation == Operation.IDLE) {
            host.withPermission(Manifest.permission.RECORD_AUDIO) {
                if (operation != Operation.IDLE) return@withPermission
                host.runtime.cancelAssistantSpeech()
                operation = Operation.MONITORING
                updateControls()
                soundModule().start()
            }
        }
    }

    private fun toggleCapture() {
        if (operation == Operation.CAPTURING) {
            stopSound("Example capture cancelled.")
            return
        }
        if (operation != Operation.IDLE || examples.size >= SOUND_EXAMPLE_COUNT) return
        if (soundLabel.text.toString().isBlank()) {
            host.status("Enter a label for this sound, then capture an example.")
            return
        }
        host.withPermission(Manifest.permission.RECORD_AUDIO) {
            if (operation != Operation.IDLE) return@withPermission
            host.runtime.cancelAssistantSpeech()
            operation = Operation.CAPTURING
            updateControls()
            soundModule().captureExample { result ->
                operation = Operation.IDLE
                val message = when (result) {
                    is SoundCaptureResult.Failure -> result.message
                    is SoundCaptureResult.Example -> {
                        if (compatibleSoundExample(examples, result.feature)) {
                            examples += result.feature
                            if (examples.size == SOUND_EXAMPLE_COUNT) "Examples ready. Save this sound."
                            else "Example ${examples.size} captured. Repeat the same sound."
                        } else {
                            "This example differed from the earlier captures. Repeat the same sound in a quiet setting."
                        }
                    }
                }
                showProgress(message)
                host.status(message)
                host.result(message)
                updateControls()
            }
        }
    }

    private fun stopSound(message: String) {
        if (operation == Operation.COMBINED) nameStatus.text = "Name listening stopped."
        operation = Operation.STOPPING
        updateControls()
        host.status("Stopping the microphone…")
        soundModule().stopAndWait {
            operation = Operation.IDLE
            showProgress()
            host.status(message)
            updateControls()
        }
    }

    private fun showProgress(message: String? = null) {
        val count = "${examples.size} of $SOUND_EXAMPLE_COUNT examples captured."
        captureProgress.text = if (message == null) count else "$count\n$message"
    }

    private fun saveSound() {
        if (operation != Operation.IDLE || examples.size != SOUND_EXAMPLE_COUNT) return
        val label = soundLabel.text.toString().trim()
        val error = store.save(label, warning.isChecked, examples)
        if (error != null) {
            host.status(error)
            showProgress(error)
        } else {
            examples.clear()
            soundLabel.text.clear()
            warning.isChecked = false
            refreshSaved()
            showProgress()
            host.result("Saved $label. It is ready for environmental sound monitoring.")
        }
        updateControls()
    }

    private fun refreshSaved() {
        savedList.removeAllViews()
        savedButtons.clear()
        val sounds = store.load()
        if (sounds == null) {
            savedList.addView(ui.label("Saved sound training could not be read. Built-in monitoring is available.", 17, ui.warning))
            val clear = ui.button("Delete unreadable sound training", false) {
                AlertDialog.Builder(host).setTitle("Delete unreadable sound training?")
                    .setMessage("Saved custom sound labels and their examples will be removed.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Delete") { _, _ ->
                        if (store.clearUnreadable()) {
                            refreshSaved()
                            host.status("Unreadable custom sound training removed.")
                        } else host.status("The sound training could not be removed.")
                    }.show()
            }
            savedButtons += clear
            savedList.addView(clear)
            return
        }
        if (sounds.isEmpty()) {
            savedList.addView(ui.label("No personal sounds saved.", 17, ui.secondary))
        }
        sounds.forEach { learned ->
            val level = if (learned.priority == Priority.WARNING) "Warning" else "Information"
            savedList.addView(ui.label("${learned.label} · $level", 18, ui.primary))
            val remove = ui.button("Delete ${learned.label}", false) {
                AlertDialog.Builder(host).setTitle("Delete ${learned.label}?")
                    .setMessage("Its saved examples will be removed.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Delete") { _, _ ->
                        if (store.delete(learned.id)) {
                            refreshSaved()
                            host.status("Removed ${learned.label}.")
                        } else host.status("The saved sound could not be removed.")
                    }.show()
            }
            savedButtons += remove
            savedList.addView(remove)
        }
        savedButtons.forEach { it.isEnabled = operation == Operation.IDLE }
    }

    private fun toggleName() {
        if (operation == Operation.NAME) {
            nameListener.stop()
            operation = Operation.IDLE
            nameStatus.text = "Name listening is off."
            host.status("Name listening stopped.")
            updateControls()
            return
        }
        if (operation != Operation.IDLE) return
        val phrase = NamePhrase.from(nameField.text.toString())
        if (phrase == null) {
            host.status("Enter the name or short phrase you want to hear.")
            return
        }
        if (!nameListener.isAvailable()) {
            nameStatus.text = "An on-device speech recognizer is unavailable on this phone."
            host.status(nameStatus.text.toString())
            return
        }
        host.withPermission(Manifest.permission.RECORD_AUDIO) {
            if (operation != Operation.IDLE) return@withPermission
            host.runtime.cancelAssistantSpeech()
            operation = Operation.NAME
            nameResult.text = ""
            updateControls()
            nameListener.start(phrase, host.runtime.profile.language)
        }
    }

    private fun updateControls() {
        val idle = operation == Operation.IDLE
        val combined = operation == Operation.COMBINED
        val monitoring = operation == Operation.MONITORING || combined
        monitorButton.text = if (monitoring) "Stop sound monitoring" else "Start sound monitoring"
        monitorButton.isEnabled = idle || monitoring
        captureButton.text = if (operation == Operation.CAPTURING) "Cancel capture"
            else "Capture example ${minOf(examples.size + 1, SOUND_EXAMPLE_COUNT)}"
        captureButton.isEnabled = operation == Operation.CAPTURING || idle && examples.size < SOUND_EXAMPLE_COUNT
        discardButton.isEnabled = idle && examples.isNotEmpty()
        saveButton.isEnabled = idle && examples.size == SOUND_EXAMPLE_COUNT
        discardButton.visibility = if (examples.isEmpty()) View.GONE else View.VISIBLE
        saveButton.visibility = if (examples.size == SOUND_EXAMPLE_COUNT) View.VISIBLE else View.GONE
        soundLabel.isEnabled = idle
        warning.isEnabled = idle
        savedButtons.forEach { it.isEnabled = idle }
        nameField.isEnabled = idle
        nameButton.text = if (operation == Operation.NAME) "Stop name listening" else "Start name listening"
        nameButton.isEnabled = idle || operation == Operation.NAME
        combinedButton.isEnabled = idle || combined
        combinedButton.text = if (combined) "Stop sound and name monitoring" else "Listen for sounds and an English wake phrase"
    }

    private fun pause() {
        val previous = operation
        sound?.close()
        sound = null
        nameListener.stop()
        operation = Operation.IDLE
        showProgress()
        if (previous == Operation.NAME || previous == Operation.COMBINED) nameStatus.text = "Name listening paused."
        if (previous != Operation.IDLE) host.status("Sound tools paused. Select a tool to resume.")
        updateControls()
    }
}
