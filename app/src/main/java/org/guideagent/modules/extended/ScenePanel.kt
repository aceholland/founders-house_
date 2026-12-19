package org.guideagent.modules.extended

import android.Manifest
import android.app.AlertDialog
import android.os.SystemClock
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.TextWatcher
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
    private val dialogue = SceneDialogue()
    private val semantic = SceneSemanticSearch(host)
    val view = ui.column()
    private var latest: SceneSnapshot? = null
    private var unsavedSnapshot = false
    private var baseline: SavedSighting? = null
    private var relatedSearchRunning = false
    private var changingPreference = false
    private var lastQuery = ""

    private val captureButton = ui.button("Describe current scene", true, ::captureScene)
    private val guideButton = ui.button("Describe recent Guide frame", false, ::describeGuideFrame)
    private val question = textInput("e.g. Where is the chair?", 180).apply {
        imeOptions = EditorInfo.IME_ACTION_SEND or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
    }
    private val askButton = ui.button("Ask about this scene", true) { askQuestion(question.text.toString()) }
    private val askVoiceButton = ui.button("Ask by voice", false) {
        host.listenTranscript { transcript ->
            question.setText(transcript)
            askQuestion(transcript)
        }
    }
    private val memoryToggle = ui.checkBox("Enable scene memory", runCatching { store.enabled }.getOrDefault(false))
    private val place = textInput("e.g. Kitchen", 80)
    private val note = textInput("e.g. Keys beside the mug", 160)
    private val revisitButton = ui.button("Set this place as a revisit", false) { selectRevisit() }
    private val revisitStatus = ui.label("Choose a saved place to compare your next view.", 16, ui.secondary)
    private val endRevisitButton = ui.button("End revisit comparison", false, ::clearRevisit)
    private val saveButton = ui.button("Save this sighting", false, ::confirmSave)
    private val search = textInput("e.g. Chair or kitchen", 120).apply {
        imeOptions = EditorInfo.IME_ACTION_SEARCH or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
    }
    private val sightings = ui.column()
    private val conversation = ui.card().apply { visibility = View.GONE }

    private val capture = SingleFrameCapture(
        host,
        onBusy = { busy ->
            captureButton.text = if (busy) "Cancel scene capture" else "Describe current scene"
            guideButton.isEnabled = !busy
            askButton.isEnabled = !busy
            askVoiceButton.isEnabled = !busy
            revisitButton.isEnabled = !busy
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
        view.addView(ui.label("Aim the rear camera. Directions follow the camera view.", 17, ui.secondary))
        view.addView(captureButton)
        view.addView(guideButton)
        conversation.addView(ui.label("Ask about the captured scene", 22, ui.primary, true))
        conversation.addView(ui.label("Ask where an object is, how far it is, how many were detected, or what changed in a revisit.", 16, ui.secondary))
        conversation.addView(question, LinearLayout.LayoutParams(-1, -2))
        conversation.addView(askButton)
        conversation.addView(askVoiceButton)
        conversation.addView(ui.button("What is closest?", false) { askQuestion("What is closest?") })
        conversation.addView(ui.button("What changed?", false) { askQuestion("What changed?") })
        ui.addBlock(view, conversation)

        val memory = ui.card()
        memory.addView(ui.label("Scene memory", 22, ui.primary, true))
        memory.addView(memoryToggle)
        memory.addView(ui.label("When you confirm, save the place, time, object descriptions and your note. The phone indexes the description for related searches. Deleting a sighting removes its index.", 16, ui.secondary))
        memory.addView(ui.label("Place label", 17, ui.primary, true).apply { labelFor = place.id })
        memory.addView(place, LinearLayout.LayoutParams(-1, -2))
        memory.addView(revisitButton)
        memory.addView(revisitStatus)
        memory.addView(endRevisitButton)
        memory.addView(ui.label("Your note (optional)", 17, ui.primary, true).apply { labelFor = note.id })
        memory.addView(note, LinearLayout.LayoutParams(-1, -2))
        memory.addView(saveButton)
        memory.addView(ui.label("Saved sightings", 20, ui.primary, true))
        memory.addView(ui.label("Search places, objects or notes", 17, ui.primary).apply { labelFor = search.id })
        memory.addView(ui.label("If an exact match is missing, the phone can look for related saved descriptions.", 16, ui.secondary))
        memory.addView(search, LinearLayout.LayoutParams(-1, -2))
        memory.addView(ui.button("Search saved sightings", false) { searchSightings() })
        memory.addView(ui.button("Show recent sightings", false) {
            search.setText("")
            searchSightings()
        })
        memory.addView(ui.button("Delete all sightings", false, ::confirmDeleteAll))
        memory.addView(sightings)
        val request = host.intent.getStringExtra(ToolActivity.EXTRA_REQUEST)
        val query = sceneMemoryQuery(request)
        host.addOptions(view, "scene memory", memory, open = query != null ||
            request?.contains("memory", ignoreCase = true) == true ||
            request?.contains("remember", ignoreCase = true) == true)
        view.addView(ui.button("Get help from a trusted contact", false, host::openTrustedContact))
        host.voiceAction("describe", "describe again", "describe scene", "आस पास बताओ", action = ::captureScene)
        host.voiceAction("closest", "what is closest") { askQuestion("What is closest?") }
        host.voiceAction("what changed") { askQuestion("What changed?") }
        host.voiceAction("ask a question", "ask") {
            host.speakThenListen("What would you like to know about this scene?", { host.status(it) }) {
                question.setText(it)
                askQuestion(it)
            }
        }
        host.onVoiceLaunch("describe scene", "describe the scene", "describe surroundings", "आस पास बताओ") {
            captureScene()
        }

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
        question.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_SEND) {
                askQuestion(question.text.toString())
                true
            } else false
        }
        place.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                if (baseline?.place?.equals(s?.toString()?.trim(), ignoreCase = true) == false) clearRevisit()
            }
            override fun afterTextChanged(s: Editable?) = Unit
        })
        host.addCleanup {
            semantic.close()
            if (relatedSearchRunning) {
                relatedSearchRunning = false
                sightings.removeAllViews()
                sightings.addView(ui.label("Related search paused. Search again when ready.", 17, ui.secondary))
            }
            store.close()
        }
        updateSaveButton()
        updateRevisitStatus()
        if (query != null) {
            search.setText(query)
            lastQuery = query
            view.post { refreshSightings(query, announce = true) }
        } else {
            refreshSightings("")
            if (requestsSceneDescription(request) && !host.intent.getBooleanExtra(ToolActivity.EXTRA_VOICE_REQUEST, false)) {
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
            conversation.visibility = View.GONE
            unsavedSnapshot = false
            dialogue.reset()
            updateSaveButton()
            hideKeyboard()
            host.status("Capturing one scene image.")
            capture.start(front = false)
        }
    }

    private fun describeGuideFrame() {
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
        conversation.visibility = View.VISIBLE
        unsavedSnapshot = true
        dialogue.reset()
        updateSaveButton()
        val comparison = revisitDescription(snapshot)
        host.result("$origin\n${snapshot.description()}${comparison?.let { "\n\n$it" }.orEmpty()}")
        host.status("Scene description ready. Camera off.")
        host.revealResult()
    }

    private fun updateSaveButton() {
        note.isEnabled = memoryToggle.isChecked
        saveButton.isEnabled = memoryToggle.isChecked && latest != null && unsavedSnapshot && !capture.running
        saveButton.alpha = if (saveButton.isEnabled) 1f else 0.55f
    }

    private fun askQuestion(text: String) {
        if (capture.running) {
            host.status("Wait for the current scene capture to finish.")
            return
        }
        hideKeyboard()
        val recall = sceneMemoryQuery(text)
        if (recall != null) {
            search.setText(recall)
            lastQuery = recall
            refreshSightings(recall, announce = true)
        } else {
            host.result(dialogue.answer(text, latest, baseline?.snapshot))
            host.revealResult()
        }
    }

    private fun selectRevisit(entry: SavedSighting? = null) {
        if (capture.running) {
            host.status("Wait for the current scene capture to finish.")
            return
        }
        val label = entry?.place ?: place.text.toString().trim()
        if (label.isBlank()) {
            place.error = "Enter a previously saved place label."
            return
        }
        val chosen = entry ?: runCatching { store.latestAtPlace(label) }.getOrElse {
            host.status("Saved sightings could not be read.")
            return
        }
        if (chosen == null) {
            host.result("No earlier sighting was saved for $label. Save a confirmed scene to establish a revisit comparison.")
            return
        }
        if (chosen.snapshot == null) {
            host.result("This earlier sighting has description text only. Capture and save a new structured scene for revisit comparison.")
            return
        }
        place.setText(chosen.place)
        baseline = chosen
        updateRevisitStatus()
        val comparison = latest?.let(::revisitDescription)
        if (comparison == null) {
            host.result("Earlier sighting selected at ${chosen.place}. Aim at the same area and capture a new view to compare.")
        } else host.result(comparison)
    }

    private fun revisitDescription(snapshot: SceneSnapshot): String? {
        val saved = baseline ?: return null
        val earlier = saved.snapshot ?: return null
        if (earlier.capturedAtMillis == snapshot.capturedAtMillis) return null
        return "Revisit compared with ${saved.place}, ${date(saved.capturedAt)}.\n" +
            compareSceneSnapshots(earlier, snapshot).description() +
            "\nDirections and distances describe each camera view. Different camera aim can change the observations."
    }

    private fun clearRevisit() {
        baseline = null
        updateRevisitStatus()
    }

    private fun updateRevisitStatus() {
        val current = baseline
        revisitStatus.text = if (current == null) "Choose a saved place to compare your next view."
            else "Comparing with ${current.place}, ${date(current.capturedAt)}."
        endRevisitButton.isEnabled = current != null
    }

    private fun confirmSave() {
        val snapshot = latest?.takeIf { unsavedSnapshot } ?: return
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
                val id = runCatching { store.save(label, snapshot, userNote) }.getOrNull()
                if (id != null) {
                    semantic.indexSaved(id, snapshot.memorySummary())
                    unsavedSnapshot = false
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
        semantic.cancel()
        relatedSearchRunning = false
        sightings.removeAllViews()
        val entries = runCatching { store.find(query) }.getOrElse {
            sightings.addView(ui.label("Saved sightings are unavailable. Try again.", 18, ui.secondary))
            if (announce) host.status("Saved sightings could not be read.")
            return
        }
        if (query.isNotEmpty() && entries.isEmpty()) {
            val candidates = runCatching { store.semanticCandidates() }.getOrElse {
                renderSightings(query, emptyList(), announce, semanticUnavailable = true)
                return
            }
            if (candidates.isNotEmpty()) {
                relatedSearchRunning = true
                sightings.addView(ui.label("Looking for related saved descriptions…", 18, ui.secondary))
                if (announce) {
                    host.clearResult()
                    host.status("Searching saved descriptions on-device.")
                }
                semantic.search(query, candidates) { result ->
                    relatedSearchRunning = false
                    result.fold(
                        onSuccess = { renderSightings(query, it, announce, related = true,
                            bounded = candidates.size == SceneMemoryStore.SEMANTIC_LIMIT) },
                        onFailure = {
                            renderSightings(query, emptyList(), announce, semanticUnavailable = true)
                        }
                    )
                }
                return
            }
        }
        renderSightings(query, entries, announce)
    }

    private fun renderSightings(query: String, entries: List<SavedSighting>, announce: Boolean,
                                related: Boolean = false, bounded: Boolean = false,
                                semanticUnavailable: Boolean = false) {
        sightings.removeAllViews()
        val summary = when {
            semanticUnavailable -> "No exact saved sightings match $query. Related search was unavailable."
            entries.isEmpty() && query.isEmpty() -> "No sightings saved."
            entries.isEmpty() && related -> "No sufficiently related saved descriptions match $query."
            entries.isEmpty() -> "No saved sightings match $query."
            related -> "Possible related saved sightings for $query. Review the recorded descriptions."
            entries.size == SceneMemoryStore.RESULT_LIMIT -> "Showing the ${entries.size} most recent matching sightings."
            entries.size == 1 -> "One saved sighting."
            else -> "${entries.size} saved sightings."
        }
        sightings.addView(ui.label(summary, 17, ui.secondary))
        if (bounded) sightings.addView(ui.label("Related search checked the ${SceneMemoryStore.SEMANTIC_LIMIT} most recent sightings.", 15, ui.secondary))
        if (announce) {
            val first = entries.firstOrNull()?.takeIf { query.isNotEmpty() }
            val firstLabel = if (related) "A possible related sighting" else "Most recent matching sighting"
            val answer = if (first == null) summary else
                "$summary\n$firstLabel was captured at ${first.place}, ${date(first.capturedAt)}.\n${first.description()}"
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
            if (entry.snapshot != null) {
                card.addView(ui.button("Compare a revisit with this sighting", false) { selectRevisit(entry) }.apply {
                    contentDescription = "Compare revisit with ${entry.place}, ${date(entry.capturedAt)}"
                })
            }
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
                    if (baseline?.id == entry.id) clearRevisit()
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
                    clearRevisit()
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
        imeOptions = EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
        isSaveEnabled = false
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
