package org.guideagent.modules.extended

import android.Manifest
import android.app.AlertDialog
import android.text.InputFilter
import android.view.View
import android.widget.Button
import org.guideagent.ui.ToolActivity
import java.text.DateFormat
import java.util.Date

/** A separately opted-in, explicitly consented workflow for a small familiar-person gallery. */
internal class KnownPeoplePanel(
    private val host: ToolActivity,
    private val useFrontCamera: () -> Boolean,
    private val onExclusive: (Boolean) -> Unit
) {
    private enum class Purpose { ENROLL, MATCH }

    private val ui = host.ui
    private val store = KnownPeopleStore(host)
    private var blocked = false
    private var changingPreference = false
    private var enrollingName: String? = null
    private var purpose: Purpose? = null
    private var pendingTemplate: FloatArray? = null
    private val samples = mutableListOf<FloatArray>()
    private var people: List<KnownPersonInfo> = emptyList()
    private val deleteButtons = mutableListOf<Button>()

    val view = ui.card()
    private val enabled = ui.checkBox("Enable known-person matching", runCatching { store.enabled }.getOrDefault(false))
    private val name = textField(host, "Name chosen by the person").apply {
        filters = arrayOf(InputFilter.LengthFilter(60))
    }
    private val speakNames = ui.checkBox("Speak possible name matches", false)
    private val enrollButton = ui.button("Enroll a consenting person", false, ::requestEnrollment)
    private val matchButton = ui.button("Check one consenting person", true, ::requestMatch)
    private val sessionStatus = ui.label("", 17, ui.secondary)
    private val sampleButton = ui.button("Capture enrollment sample", true, ::captureSample)
    private val cancelButton = ui.button("Cancel known-person session", false) {
        endSession()
        host.clearResult()
        host.status("Known-person session cancelled. Camera off.")
    }
    private val eraseButton = ui.button("Delete all known-person templates", false, ::confirmEraseAll)
    private val list = ui.column()

    private val capture = SingleFrameCapture(
        host,
        onBusy = { busy ->
            if (busy) {
                host.clearResult()
                host.runtime.cancelAssistantSpeech()
            } else host.status("Camera off.")
            updateControls()
        },
        onResult = { result: Result<KnownFaceReading> -> processCapture(result) },
        analyze = { bitmap ->
            try { detectKnownFace(host, bitmap) } catch (_: LinkageError) {
                KnownFaceReading.Unclear("The offline face embedding runtime is unavailable on this device.")
            }
        },
        discard = { reading -> (reading as? KnownFaceReading.Embedding)?.vector?.fill(0f) }
    )

    init {
        view.addView(ui.label("Known people", 22, ui.primary, true))
        view.addView(ui.label("Ask the person to agree before enrollment and each matching scan. "
            + "The encrypted face template stays on this phone. Speaking a possible match sends the name to ElevenLabs. "
            + "Possible matches need confirmation from the person.", 17, ui.secondary))
        view.addView(enabled)
        view.addView(name)
        view.addView(enrollButton)
        view.addView(speakNames)
        view.addView(matchButton)
        view.addView(sessionStatus)
        view.addView(sampleButton)
        view.addView(cancelButton)
        view.addView(ui.label("Enrolled people", 19, ui.primary, true))
        view.addView(eraseButton)
        view.addView(list)

        enabled.setOnCheckedChangeListener { _, checked ->
            if (changingPreference) return@setOnCheckedChangeListener
            if (!checked) endSession()
            val saved = runCatching { store.setEnabled(checked) }.getOrDefault(false)
            if (!saved) {
                changingPreference = true
                enabled.isChecked = false
                runCatching { store.setEnabled(false) }
                changingPreference = false
                endSession()
                host.status("The known-person preference could not be saved.")
            } else {
                host.status(if (checked) "Known-person matching enabled. Obtain consent for each scan."
                    else "Known-person matching disabled.")
            }
            updateControls()
        }
        host.addCleanup {
            endSession()
            host.clearResult()
        }
        refreshPeople()
    }

    fun setCueBusy(busy: Boolean) {
        blocked = busy
        updateControls()
    }

    private fun requestEnrollment() {
        if (!enabled.isChecked || exclusive() || blocked) return
        val label = name.text.toString().trim()
        if (label.isBlank() || label.length > 60 || label.any { it.isISOControl() }) {
            name.error = "Enter the person's chosen name."
            return
        }
        val replacing = people.any { it.name.equals(label, ignoreCase = true) }
        if (!replacing && people.size >= KnownPersonMatcher.MAX_PEOPLE) {
            host.status("Delete an enrolled person before adding another.")
            return
        }
        host.withPermission(Manifest.permission.CAMERA) {
            AlertDialog.Builder(host)
                .setTitle("Consent to face enrollment")
                .setMessage("Person being enrolled, do you agree to three temporary face scans and an encrypted face template stored on this phone under the name $label? " +
                    "Matching will be limited to explicit scans and you can request deletion. " +
                    if (replacing) "This will replace the previous enrollment under that name." else "")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("I agree to enroll") { _, _ ->
                    if (enabled.isChecked) {
                        endSession()
                        enrollingName = label
                        updateControls()
                        host.status("Enrollment ready. Centre the person's full face and capture the first sample.")
                    }
                }
                .show()
        }
    }

    private fun requestMatch() {
        if (!enabled.isChecked || exclusive() || blocked || people.isEmpty()) return
        host.withPermission(Manifest.permission.CAMERA) {
            AlertDialog.Builder(host)
                .setTitle("Consent to one face match")
                .setMessage("The person in view, do you agree to one temporary face scan compared locally with the enrolled people?")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("I agree to this scan") { _, _ ->
                    if (enabled.isChecked) startCapture(Purpose.MATCH)
                }
                .show()
        }
    }

    private fun captureSample() {
        if (enrollingName == null || pendingTemplate != null || capture.running) return
        startCapture(Purpose.ENROLL)
    }

    private fun startCapture(operation: Purpose) {
        purpose = operation
        host.status("Capturing one consenting face. Hold the phone steady.")
        capture.start(front = useFrontCamera())
        updateControls()
    }

    private fun processCapture(result: Result<KnownFaceReading>) {
        val operation = purpose
        purpose = null
        if (operation == null || !enabled.isChecked) {
            (result.getOrNull() as? KnownFaceReading.Embedding)?.vector?.fill(0f)
            updateControls()
            return
        }
        val reading = result.getOrElse {
            updateControls()
            host.result("Known-person scan unavailable. Check the camera and try again.", speak = false)
            return
        }
        when (reading) {
            is KnownFaceReading.Unclear -> {
                updateControls()
                host.result(reading.message, speak = false)
                if (speakNames.isChecked) host.speak(reading.message)
            }
            is KnownFaceReading.Embedding -> {
                if (operation == Purpose.ENROLL) acceptSample(reading.vector)
                else match(reading.vector)
            }
        }
    }

    private fun acceptSample(vector: FloatArray) {
        val label = enrollingName
        if (label == null) {
            vector.fill(0f)
            return
        }
        samples += vector
        if (samples.size < KnownPersonMatcher.ENROLLMENT_SAMPLES) {
            updateControls()
            host.result("Sample ${samples.size} accepted. Ask the same person to adjust their position slightly and capture the next sample.")
            return
        }
        val template = KnownPersonMatcher.enroll(samples)
        samples.forEach { it.fill(0f) }
        samples.clear()
        if (template == null) {
            endSession()
            host.result("Enrollment samples were inconsistent. Ask the person for consent and try again.")
            return
        }
        pendingTemplate = template
        updateControls()
        AlertDialog.Builder(host)
            .setTitle("Save the agreed enrollment?")
            .setMessage("Save an encrypted face template under $label on this phone.")
            .setNegativeButton("Cancel") { _, _ -> endSession() }
            .setPositiveButton("Save agreed template") { _, _ ->
                if (pendingTemplate !== template || enrollingName != label || !enabled.isChecked) return@setPositiveButton
                val saved = runCatching { store.save(label, System.currentTimeMillis(), template) }.getOrDefault(false)
                endSession()
                refreshPeople()
                host.result(if (saved) "Consenting person enrolled." else "The encrypted face template could not be saved.")
            }
            .setOnCancelListener { endSession() }
            .show()
    }

    private fun match(vector: FloatArray) {
        val result = try { runCatching { store.match(vector) } } finally { vector.fill(0f) }
        updateControls()
        val message = result.fold(
            onSuccess = { candidate ->
                if (candidate == null) "No confident match to an enrolled person."
                else "Possible match to ${candidate.name}, an enrolled person. Please confirm with them."
            },
            onFailure = { "The encrypted known-person gallery is unavailable." }
        )
        host.result(message, speak = false)
        if (speakNames.isChecked) host.speak(message)
    }

    private fun confirmDelete(person: KnownPersonInfo) {
        AlertDialog.Builder(host)
            .setTitle("Delete this person's face template?")
            .setMessage(person.name)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Delete") { _, _ ->
                val deleted = runCatching { store.delete(person.name) }.getOrDefault(false)
                refreshPeople()
                host.result(if (deleted) "Known-person template deleted." else "The template could not be deleted.", speak = false)
            }
            .show()
    }

    private fun confirmEraseAll() {
        AlertDialog.Builder(host)
            .setTitle("Delete all known-person templates?")
            .setMessage("All enrolled names and encrypted face templates will be removed from this phone.")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Delete all") { _, _ ->
                val erased = runCatching { store.eraseAll() }.isSuccess
                refreshPeople()
                host.result(if (erased) "Known-person gallery cleared." else "The gallery could not be erased.", speak = false)
            }
            .show()
    }

    private fun refreshPeople() {
        list.removeAllViews()
        deleteButtons.clear()
        people = runCatching { store.people() }.getOrElse {
            list.addView(ui.label("Known-person gallery unavailable. You can erase saved templates.", 17, ui.secondary))
            emptyList()
        }
        if (people.isEmpty() && list.childCount == 0) list.addView(ui.label("No people enrolled.", 16, ui.secondary))
        for (person in people) {
            val card = ui.card(ui.neutral, ui.divider, padding = 12)
            card.addView(ui.label(person.name, 18, ui.primary, true))
            card.addView(ui.label("Enrolled ${DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(person.enrolledAt))}", 15, ui.secondary))
            val button = ui.button("Delete this template", false) { confirmDelete(person) }.apply {
                contentDescription = "Delete face template for ${person.name}"
            }
            card.addView(button)
            deleteButtons += button
            ui.addBlock(list, card, 4)
        }
        updateControls()
    }

    private fun endSession() {
        capture.cancel()
        purpose = null
        enrollingName = null
        pendingTemplate?.fill(0f)
        pendingTemplate = null
        samples.forEach { it.fill(0f) }
        samples.clear()
        updateControls()
    }

    private fun exclusive(): Boolean = enrollingName != null || purpose != null

    private fun updateControls() {
        val active = exclusive()
        enabled.isEnabled = !blocked
        name.isEnabled = enabled.isChecked && !blocked && !active
        speakNames.isEnabled = enabled.isChecked && !blocked
        enrollButton.isEnabled = enabled.isChecked && !blocked && !active
        matchButton.isEnabled = enabled.isChecked && !blocked && !active && people.isNotEmpty()
        eraseButton.isEnabled = !blocked && !active
        deleteButtons.forEach { it.isEnabled = !blocked && !active }
        cancelButton.visibility = if (active) View.VISIBLE else View.GONE
        sampleButton.visibility = if (enrollingName != null && pendingTemplate == null) View.VISIBLE else View.GONE
        sampleButton.isEnabled = !capture.running && enabled.isChecked && !blocked
        sampleButton.text = "Capture sample ${samples.size + 1} of ${KnownPersonMatcher.ENROLLMENT_SAMPLES}"
        sessionStatus.text = when {
            enrollingName != null -> "Enrollment in progress. Capture three views of the same consenting person."
            purpose == Purpose.MATCH -> "Matching one consenting face."
            else -> ""
        }
        sessionStatus.visibility = if (active) View.VISIBLE else View.GONE
        onExclusive(active)
    }
}
