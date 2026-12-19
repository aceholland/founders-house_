package org.guideagent.modules.extended

import android.Manifest
import android.app.AlertDialog
import android.os.SystemClock
import android.text.InputFilter
import android.text.InputType
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.LinearLayout
import org.guideagent.modules.guide.RecentGuideFrame
import org.guideagent.modules.guide.RecentGuideScene
import org.guideagent.modules.guide.SceneSnapshot
import org.guideagent.ui.ToolActivity
import java.text.DateFormat
import java.util.Date

internal fun buildScenePanel(host: ToolActivity): LinearLayout = ScenePanel(host).view

private class ScenePanel(private val host: ToolActivity) {
    private val ui = host.ui
    private val store = SceneMemoryStore(host)
    val view = ui.column()
    private var latest: SceneSnapshot? = null
    private var changingPreference = false
    private var lastQuery = ""

    private val captureButton = ui.button("Describe current scene", true, ::captureScene)
    private val guideButton = ui.button("Describe recent Guide frame", false, ::describeGuideFrame)
    private val memoryToggle = ui.checkBox("Enable scene memory", runCatching { store.enabled }.getOrDefault(false))
    private val place = textInput("e.g. Kitchen", 80)
    private val note = textInput("e.g. Keys beside the mug", 160)
    private val saveButton = ui.button("Save this sighting", false, ::confirmSave)
    private val search = textInput("e.g. Chair or kitchen", 120).apply { imeOptions = EditorInfo.IME_ACTION_SEARCH }
    private val sightings = ui.column()

    private val capture = SingleFrameCapture(
        host,
        onBusy = { busy ->
            captureButton.text = if (busy) "Cancel scene capture" else "Describe current scene"
            guideButton.isEnabled = !busy
            updateSaveButton()
            if (busy) {
                host.clearResult()
                host.runtime.cancelAssistantSpeech()
            } else host.status("Camera off.")
        },
        onResult = { result: Result<SceneSnapshot> ->
            result.fold(
                onSuccess = { showSnapshot(it, "Rear camera snapshot.") },
                onFailure = {
                    host.result("Scene capture unavailable.", speak = false)
                    host.status("Check camera access and try again.")
                }
            )
        },
        analyze = { bitmap -> detectCameraScene(host, bitmap) }
    )

    init {
        view.addView(ui.label("Hold the phone upright and point the rear camera at the scene. Directions refer to the camera view.", 18, ui.secondary))
        view.addView(captureButton)
        view.addView(guideButton)
        view.addView(ui.label("A recent Guide frame can include metric depth estimates. They describe the earlier view.", 16, ui.secondary))
        view.addView(ui.button("Get help from a trusted contact", false, host::openTrustedContact))

        val memory = ui.card()
        memory.addView(ui.label("Scene memory", 22, ui.primary, true))
        memory.addView(memoryToggle)
        memory.addView(ui.label("Only the place, capture time, description and any note you confirm are saved to this phone.", 16, ui.secondary))
        memory.addView(ui.label("Place label", 17, ui.primary, true).apply { labelFor = place.id })
        memory.addView(place, LinearLayout.LayoutParams(-1, -2))
        memory.addView(ui.label("Your note (optional)", 17, ui.primary, true).apply { labelFor = note.id })
        memory.addView(note, LinearLayout.LayoutParams(-1, -2))
        memory.addView(saveButton)
        memory.addView(ui.label("Saved sightings", 20, ui.primary, true))
        memory.addView(ui.label("Search places, objects or notes", 17, ui.primary).apply { labelFor = search.id })
        memory.addView(search, LinearLayout.LayoutParams(-1, -2))
        memory.addView(ui.button("Search saved sightings", false) { searchSightings() })
        memory.addView(ui.button("Show recent sightings", false) {
            search.setText("")
            searchSightings()
        })
        memory.addView(ui.button("Delete all sightings", false, ::confirmDeleteAll))
        memory.addView(sightings)
        ui.addBlock(view, memory)

        memoryToggle.setOnCheckedChangeListener { _, checked ->
            if (!changingPreference) {
                val saved = runCatching { store.setEnabled(checked) }.getOrDefault(false)
                if (!saved) {
                    changingPreference = true
                    memoryToggle.isChecked = false
                    runCatching { store.setEnabled(false) }
                    changingPreference = false
                    host.status("The memory setting could not be saved.")
                } else {
                    host.status(if (checked) "Scene memory enabled. Confirm each save."
                        else "Scene memory disabled. Saved sightings are still available to review or delete.")
                }
                updateSaveButton()
            }
        }
        search.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_SEARCH) {
                searchSightings()
                true
            } else false
        }
        host.addCleanup { store.close() }
        updateSaveButton()
        val request = host.intent.getStringExtra(ToolActivity.EXTRA_REQUEST)
        val query = sceneMemoryQuery(request)
        if (query != null) {
            search.setText(query)
            lastQuery = query
            view.post { refreshSightings(query, announce = true) }
        } else {
            refreshSightings("")
            if (requestsSceneDescription(request)) {
                view.post {
                    RecentGuideScene.recent(SystemClock.elapsedRealtime())?.let(::showGuideFrame)
                }
            }
        }
    }

    private fun captureScene() {
        if (capture.running) {
            capture.cancel()
            host.result("Scene capture cancelled.", speak = false)
            host.status("Scene capture cancelled.")
            return
        }
        host.withPermission(Manifest.permission.CAMERA) {
            latest = null
            updateSaveButton()
            hideKeyboard()
            host.status("Capturing one scene image.")
            capture.start(front = false)
        }
    }

    private fun describeGuideFrame() {
        latest = null
        updateSaveButton()
        val recent = RecentGuideScene.recent(SystemClock.elapsedRealtime())
        if (recent == null) {
            host.result("There is no recent Guide frame. Describe the current scene to identify objects without depth.")
            host.status("No Guide frame available from the last eight seconds.")
            return
        }
        showGuideFrame(recent)
    }

    private fun showGuideFrame(recent: RecentGuideFrame) {
        val seconds = recent.ageMillis / 1_000
        val age = when (seconds) {
            0L -> "less than a second ago"
            1L -> "one second ago"
            else -> "$seconds seconds ago"
        }
        showSnapshot(recent.snapshot, "Guide frame captured $age. Directions and distances refer to that frame.")
    }

    private fun showSnapshot(snapshot: SceneSnapshot, origin: String) {
        latest = snapshot
        updateSaveButton()
        host.result("$origin\n${snapshot.description()}")
        host.status("Scene description ready. Camera off.")
    }

    private fun updateSaveButton() {
        place.isEnabled = memoryToggle.isChecked
        note.isEnabled = memoryToggle.isChecked
        saveButton.isEnabled = memoryToggle.isChecked && latest != null && !capture.running
        saveButton.alpha = if (saveButton.isEnabled) 1f else 0.55f
    }

    private fun confirmSave() {
        val snapshot = latest ?: return
        val label = place.text.toString().trim()
        val userNote = note.text.toString().trim()
        if (label.isEmpty()) {
            place.error = "Enter a place label."
            place.requestFocus()
            host.status("Enter where this scene was captured.")
            return
        }
        hideKeyboard()
        AlertDialog.Builder(host)
            .setTitle("Save this sighting?")
            .setMessage("$label\n${date(snapshot.capturedAtMillis)}\n\n${sightingDescription(snapshot.memorySummary(), userNote)}")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Save sighting") { _, _ ->
                if (runCatching { store.save(label, snapshot, userNote) }.getOrDefault(false)) {
                    latest = null
                    note.setText("")
                    updateSaveButton()
                    search.setText("")
                    lastQuery = ""
                    refreshSightings("")
                    host.result("Sighting saved for $label.")
                    host.status("Sighting saved.")
                } else {
                    host.status("The sighting could not be saved. Check that scene memory is enabled and try again.")
                }
            }
            .show()
    }

    private fun searchSightings() {
        hideKeyboard()
        lastQuery = search.text.toString().trim()
        refreshSightings(lastQuery, announce = true)
    }

    private fun refreshSightings(query: String, announce: Boolean = false) {
        sightings.removeAllViews()
        val entries = runCatching { store.find(query) }.getOrElse {
            sightings.addView(ui.label("Saved sightings are unavailable. Try again.", 18, ui.secondary))
            if (announce) host.status("Saved sightings could not be read.")
            return
        }
        val summary = when {
            entries.isEmpty() && query.isEmpty() -> "No sightings saved."
            entries.isEmpty() -> "No saved sightings match $query."
            entries.size == SceneMemoryStore.RESULT_LIMIT -> "Showing the ${entries.size} most recent matching sightings."
            entries.size == 1 -> "One saved sighting."
            else -> "${entries.size} saved sightings."
        }
        sightings.addView(ui.label(summary, 17, ui.secondary))
        if (announce) {
            val mostRecent = entries.firstOrNull()?.takeIf { query.isNotEmpty() }
            val answer = if (mostRecent == null) summary else
                "$summary\nMost recent matching sighting was captured at ${mostRecent.place}, ${date(mostRecent.capturedAt)}.\n${mostRecent.description()}"
            host.result(answer)
        }
        for (entry in entries) {
            val card = ui.card(ui.neutral, ui.divider, padding = 12)
            card.addView(ui.label(entry.place, 19, ui.primary, true))
            card.addView(ui.label(date(entry.capturedAt), 15, ui.secondary))
            card.addView(ui.label(entry.description(), 17, ui.primary))
            card.addView(ui.button("Read sighting", false) {
                val description = "${entry.place}, ${date(entry.capturedAt)}.\n${entry.description()}"
                host.result(description, speak = false)
                host.speak(description)
            }.apply { contentDescription = "Read sighting at ${entry.place}, ${date(entry.capturedAt)}" })
            card.addView(ui.button("Delete sighting", false) { confirmDelete(entry) }.apply {
                contentDescription = "Delete sighting at ${entry.place}, ${date(entry.capturedAt)}"
            })
            ui.addBlock(sightings, card, 4)
        }
    }

    private fun confirmDelete(entry: SavedSighting) {
        AlertDialog.Builder(host)
            .setTitle("Delete this sighting?")
            .setMessage("${entry.place}, ${date(entry.capturedAt)}")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Delete sighting") { _, _ ->
                if (runCatching { store.delete(entry.id) }.getOrDefault(false)) {
                    refreshSightings(lastQuery)
                    host.result("Sighting deleted.")
                    host.status("Sighting deleted.")
                } else host.status("The sighting could not be deleted. Try again.")
            }
            .show()
    }

    private fun confirmDeleteAll() {
        AlertDialog.Builder(host)
            .setTitle("Delete all saved sightings?")
            .setMessage("All saved scene descriptions, place labels, notes and capture times will be removed.")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Delete all") { _, _ ->
                if (runCatching { store.deleteAll() }.isSuccess) {
                    search.setText("")
                    lastQuery = ""
                    refreshSightings("")
                    host.result("Scene memory cleared.")
                    host.status("Scene memory cleared.")
                } else host.status("Scene memory could not be cleared. Try again.")
            }
            .show()
    }

    private fun textInput(placeholder: String, maxLength: Int) = EditText(host).apply {
        id = View.generateViewId()
        hint = placeholder
        setSingleLine(true)
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        textSize = 18f
        setTextColor(ui.primary)
        setHintTextColor(ui.secondary)
        background = ui.surface(ui.panel, ui.border, radius = 14)
        setPadding(ui.dp(14), ui.dp(8), ui.dp(14), ui.dp(8))
        minHeight = ui.dp(54)
        filters = arrayOf(InputFilter.LengthFilter(maxLength))
    }

    private fun hideKeyboard() {
        host.getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(view.windowToken, 0)
    }

    private fun date(milliseconds: Long) =
        DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(milliseconds))
}
