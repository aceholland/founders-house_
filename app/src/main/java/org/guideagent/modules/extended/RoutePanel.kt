package org.guideagent.modules.extended

import android.Manifest
import android.net.Uri
import android.os.SystemClock
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.TextWatcher
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.AutoCompleteTextView
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Spinner
import org.guideagent.core.GuideAid
import org.guideagent.modules.guide.RecentGuideScene
import org.guideagent.modules.guide.SceneSnapshot
import org.guideagent.ui.ToolActivity
import java.text.DateFormat
import java.text.NumberFormat
import java.util.Date
import kotlin.math.abs
import kotlin.math.roundToInt

internal fun buildRoutePanel(host: ToolActivity): LinearLayout = RoutePanel(host).view

private class RoutePanel(private val host: ToolActivity) {
    private data class PlannedRoute(val plan: RoutePlan, val preferences: RoutePreferences, val reports: List<RouteReport>)
    private data class EvidenceTarget(val graphId: String, val segmentId: String)
    private data class PendingEvidence(val target: EvidenceTarget, val observation: RouteReportEvidence)

    private val ui = host.ui
    private val store = RouteLocalStore(host)
    private var graph = syntheticRouteGraph()
    private var busy = false
    private val dayMillis = 24 * 60 * 60 * 1000L
    private val expiryDays = listOf(1, 7, 30)
    private val reportKinds = RouteReportKind.entries
    private val profiles = RouteProfile.entries
    private var displayedProfile: RouteProfile? = null
    private var planned: PlannedRoute? = null
    private var matcher: RouteProgressMatcher? = null
    private var latestMatch: RouteProgressMatch? = null
    private var lastGpsAnnouncement: String? = null
    private var captureTarget: EvidenceTarget? = null
    private var pendingEvidence: PendingEvidence? = null
    private val gpsOwner = RouteGuideContext.newGpsOwner()

    val view = ui.column()
    private val graphLabel = ui.label("", 19, ui.primary, heading = true).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val graphDetails = ui.label("", 16, ui.secondary)
    private val startInput = suggestionInput("Start place or node ID")
    private val endInput = suggestionInput("Destination place or node ID")
    private val profile = spinner(profiles.map { it.title })
    private val uphill = numberInput()
    private val downhill = numberInput()
    private val minimumWidth = numberInput().apply { hint = "Optional" }
    private val allowSteps = ui.checkBox("Allow steps", false)
    private val allowCurbs = ui.checkBox("Allow raised or rolled curbs", false)
    private val allowUnknown = ui.checkBox("Include paths with unknown slope, curb or requested width details", false)
    private val routeOutput = ui.label("Choose places and preferences to plan.", 18, ui.primary).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        setTextIsSelectable(true)
    }
    private val routeSteps = ui.label("", 17, ui.primary).apply { setTextIsSelectable(true) }
    private val stepControls = ui.column()
    private val navigationCard = ui.card()
    private val reportEdge = suggestionInput("Segment ID or description")
    private val reportKind = spinner(reportKinds.map { it.title })
    private val expiry = spinner(expiryDays.map { if (it == 1) "1 day" else "$it days" })
    private val note = EditText(host).apply {
        id = View.generateViewId()
        hint = "Optional observation"
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        filters = arrayOf(InputFilter.LengthFilter(160))
        styleInput(this)
    }
    private val confirmed = ui.checkBox("I personally observed and confirm this condition", false)
    private val reportsText = ui.label("", 16, ui.primary).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val gpsText = ui.label("Plan a route on an imported graph to use GPS progress.", 18, ui.primary).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val evidenceText = ui.label("No camera or Guide observation attached.", 16, ui.secondary).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val guideContextText = ui.label("", 16, ui.secondary).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }

    private val importButton = ui.button("Import local pedestrian map file", true) {
        host.pickDocument("*/*", ::importDocument)
    }
    private val savedButton = ui.button("Use saved imported graph", false) { loadSavedGraph() }
    private val exampleButton = ui.button("Use synthetic example", false) { selectGraph(syntheticRouteGraph()) }
    private val parkButton = ui.button("Open Bengaluru practice map", false) {
        loadGraphInBackground("Opening the offline Cubbon Park map…") {
            host.assets.open("maps/cubbon_park.osm").use { RouteDocument.parse(readRouteDocument(it)) }
        }
    }
    private val planButton = ui.button("Plan accessible route", true) { plan() }
    private val startGpsButton = ui.button("Start GPS route progress", true, ::startGps)
    private val stopGpsButton = ui.button("Stop GPS progress", false) { stopGps("GPS follow stopped.") }
    private val startGuideButton = ui.button("Start Guide with this route", true, ::startGuideWithRoute)
    private val matchedSegmentButton = ui.button("Use GPS-estimated segment for report", false, ::useMatchedSegment)
    private val saveReportButton = ui.button("Save confirmed report", true) { saveReport() }
    private val editReportButton = ui.button("Load selected report to edit", false) { editReport() }
    private val removeReportButton = ui.button("Remove my reports for this segment", false) { removeReport() }
    private val captureButton = ui.button("Capture one camera view as evidence", false, ::captureObservation)
    private val recentGuideButton = ui.button("Attach recent Guide observation", false, ::attachGuideObservation)
    private val clearEvidenceButton = ui.button("Clear attached observation", false, ::clearEvidence)
    private val shareSegmentButton = ui.button("Share selected segment advisory with Guide", false, ::shareSegment)
    private val clearContextButton = ui.button("Clear shared Guide route advisory", false, ::clearGuideContext)
    private val motionButton = ui.button("Observe wheelchair motion", false, ::startMotion)
    private val motion = WheelchairSurfaceCapture(host, ::onMotion)
    private var motionTarget: EvidenceTarget? = null
    private var motionUsesGps = false
    private val exchange = RouteExchangePanel(host, store, { graph }, ::selectedReportEdge,
        { reportKinds[reportKind.selectedItemPosition] }) {
        RouteGuideContext.clearForGraph(graph.id)
        clearRoute()
        refreshReports()
        refreshGuideContextText()
    }
    private val gps = ForegroundRouteGps(host, ::onGpsFix, ::onGpsSignal)
    private val capture = SingleFrameCapture(
        host,
        onBusy = { active ->
            captureButton.text = if (active) "Cancel camera observation" else "Capture one camera view as evidence"
            recentGuideButton.isEnabled = !active && !busy && !graph.example
            saveReportButton.isEnabled = !active && !busy
            if (active) host.runtime.cancelAssistantSpeech()
        },
        onResult = ::onCameraObservation,
        analyze = { bitmap -> detectCameraScene(host, bitmap) }
    )

    init {
        val sourceCard = ui.card()
        sourceCard.addView(graphLabel)
        sourceCard.addView(graphDetails)
        sourceCard.addView(importButton)
        sourceCard.addView(savedButton)
        sourceCard.addView(exampleButton)
        sourceCard.addView(parkButton)
        host.addOptions(sourceCard, "supported map formats", ui.label("Import a local OSM XML export (.osm), an OpenSidewalks GeoJSON FeatureCollection or a ZIP containing its node and edge collections. OpenSidewalks uses Point _id and LineString _id, _u_id, _v_id and highway fields. Incline, width, curb and other supplied accessibility tags affect route costs. Limit 8 MB, 50,000 features, and 24 MB expanded ZIP data.", 16, ui.secondary))
        ui.addBlock(view, sourceCard)

        val planCard = ui.card()
        planCard.addView(ui.label("Plan a trip", 22, ui.primary, heading = true))
        planCard.addField("Start place or node ID", startInput)
        planCard.addField("Destination place or node ID", endInput)
        planCard.addField("Mobility profile", profile)
        host.addOptions(planCard, "slope, width and barriers", ui.column().apply {
            addField("Maximum uphill grade (%)", uphill)
            addField("Maximum downhill grade (%)", downhill)
            addField("Minimum clear path width (meters, optional)", this@RoutePanel.minimumWidth)
            addView(allowSteps)
            addView(allowCurbs)
            addView(allowUnknown)
        })
        planCard.addView(planButton)
        planCard.addView(routeOutput)
        host.addOptions(stepControls, "route steps", routeSteps)
        planCard.addView(stepControls)
        planCard.addView(ui.label("Route estimates use stored map attributes and confirmed observations. Check path conditions during travel.", 16, ui.secondary))
        ui.addBlock(view, planCard)

        navigationCard.addView(ui.label("GPS route progress", 22, ui.primary, heading = true))
        navigationCard.addView(ui.label("Use precise GPS while this screen is open. Position and direction are estimates from the mapped path. Progress pauses for inaccurate, unclear or off-route fixes. Check crossings, obstacles and path conditions in your surroundings.", 16, ui.secondary))
        navigationCard.addView(startGpsButton)
        navigationCard.addView(stopGpsButton)
        navigationCard.addView(gpsText)
        navigationCard.addView(matchedSegmentButton)
        navigationCard.addView(startGuideButton)
        navigationCard.addView(ui.label("Open the camera Guide together with offline GPS progress for this imported route. Both run only during the foreground Guide session. Mapped directions are estimates. Continue checking your surroundings and mobility aid.", 16, ui.secondary))
        ui.addBlock(view, navigationCard)

        val reportCard = ui.card()
        reportCard.addView(ui.label("Local accessibility reports", 22, ui.primary, heading = true))
        reportCard.addView(ui.label("Add a first-hand observation for a segment. Confirmed reports expire and affect future route estimates. Sharing a file is optional.", 16, ui.secondary))
        reportCard.addField("Segment ID or description", reportEdge)
        reportCard.addField("Observed condition", reportKind)
        reportCard.addField("Expires after", expiry)
        reportCard.addField("Optional note", note)
        reportCard.addView(ui.label("Optional observed evidence", 18, ui.primary, heading = true))
        reportCard.addView(ui.label("Point at the selected segment. The camera identifies general objects and a recent Guide observation may include depth. Confirm the actual pathway condition yourself. Only the derived observation text can be saved.", 16, ui.secondary))
        reportCard.addView(captureButton)
        reportCard.addView(recentGuideButton)
        reportCard.addView(ui.button("Review last GPS-linked Guide hazard", false) {
            val draft = GuideHazardDrafts.recent(graph.id, SystemClock.elapsedRealtime())
            val edge = draft?.let { graph.findEdge(it.edgeId) }
            if (draft == null || edge == null) host.status("No recent Guide hazard with a confident GPS segment on this map.")
            else {
                clearEvidence()
                reportEdge.setText(graph.edgeChoice(edge), false)
                reportKind.setSelection(reportKinds.indexOf(draft.kind))
                attachObservation(EvidenceTarget(graph.id, edge.id), draft.evidence)
            }
        })
        reportCard.addView(ui.label("With the phone secured to the chair, observe up to 15 seconds of ordinary rolling on the selected segment. The model can suggest a rough patch or a bump for review. With GPS following, the segment must stay unambiguous.", 16, ui.secondary))
        reportCard.addView(motionButton)
        reportCard.addView(clearEvidenceButton)
        reportCard.addView(evidenceText)
        reportCard.addView(confirmed)
        reportCard.addView(saveReportButton)
        reportCard.addView(editReportButton)
        reportCard.addView(removeReportButton)
        reportCard.addView(reportsText)
        reportCard.addView(ui.label("Guide route advisory", 18, ui.primary, heading = true))
        reportCard.addView(ui.label("Explicitly share a selected imported segment and its active report with Guide for ten minutes. A GPS estimate alone cannot establish a nearby hazard.", 16, ui.secondary))
        reportCard.addView(shareSegmentButton)
        reportCard.addView(clearContextButton)
        reportCard.addView(guideContextText)
        host.addOptions(view, "local reports and wheelchair motion", reportCard,
            canClose = { !capture.running && !motion.running })
        host.addOptions(view, "report file exchange", exchange.view)
        host.voiceAction("plan route", "plan accessible route") {
            if (busy) host.result("Wait for the map to finish loading.") else plan()
        }
        host.voiceAction("read steps", "read directions") {
            host.speak(routeSteps.text.toString().ifBlank { "Plan a route first." })
        }

        expiry.setSelection(1)
        val startingProfile = configuredMobilityProfile() ?: profiles.first()
        profile.setSelection(profiles.indexOf(startingProfile))
        applyProfile(startingProfile)
        profile.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, child: View?, position: Int, id: Long) {
                applyProfile(profiles[position])
            }
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }
        listOf(startInput, endInput, uphill, downhill).forEach { watchText(it, ::clearRoute) }
        watchText(minimumWidth) {
            RouteGuideContext.clearForGraph(graph.id)
            clearRoute()
        }
        listOf(allowSteps, allowCurbs, allowUnknown).forEach { it.setOnCheckedChangeListener { _, _ -> clearRoute() } }
        watchText(reportEdge) { clearEvidence() }
        watchText(note) { confirmed.isChecked = false }
        listOf(reportKind, expiry).forEach { selection ->
            selection.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                override fun onItemSelected(parent: AdapterView<*>?, child: View?, position: Int, id: Long) {
                    confirmed.isChecked = false
                }
                override fun onNothingSelected(parent: AdapterView<*>?) = Unit
            }
        }

        selectGraph(graph)
        if (store.hasGraph()) loadSavedGraph()
        host.addCleanup {
            stopMotion()
            stopGps("GPS progress paused because the route screen left the foreground.")
        }
    }

    private fun styleInput(input: EditText) {
        input.setTextColor(ui.primary)
        input.setHintTextColor(ui.secondary)
        input.textSize = 18f
        input.minHeight = ui.dp(52)
        input.setPadding(ui.dp(12), ui.dp(10), ui.dp(12), ui.dp(10))
        input.background = ui.surface(ui.panel, ui.border, radius = 12)
    }

    private fun suggestionInput(hintText: String) = AutoCompleteTextView(host).apply {
        id = View.generateViewId()
        hint = hintText
        setSingleLine(true)
        threshold = 1
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        styleInput(this)
        setOnClickListener { if (text.isEmpty()) showDropDown() }
    }

    private fun numberInput() = EditText(host).apply {
        id = View.generateViewId()
        inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
        setSingleLine(true)
        styleInput(this)
    }

    private fun spinner(options: List<String>) = Spinner(host).apply {
        id = View.generateViewId()
        minimumHeight = ui.dp(52)
        adapter = ArrayAdapter(host, android.R.layout.simple_spinner_item, options).apply {
            setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        }
    }

    private fun LinearLayout.addField(label: String, input: View) {
        addView(ui.label(label, 17, ui.primary).apply { labelFor = input.id })
        addView(input, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = ui.dp(7) })
    }

    private fun suggestions(input: AutoCompleteTextView, choices: List<String>) {
        input.setAdapter(ArrayAdapter(host, android.R.layout.simple_dropdown_item_1line, choices))
    }

    private fun watchText(input: EditText, change: () -> Unit) {
        input.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) { change() }
            override fun afterTextChanged(s: Editable?) = Unit
        })
    }

    private fun applyProfile(selected: RouteProfile) {
        if (displayedProfile == selected) return
        if (displayedProfile != null) RouteGuideContext.clearForGraph(graph.id)
        displayedProfile = selected
        val prefs = selected.preferences()
        uphill.setText((prefs.maxUphill * 100).roundToInt().toString())
        downhill.setText((prefs.maxDownhill * 100).roundToInt().toString())
        val configured = host.runtime.profile
        minimumWidth.setText(if (configuredMobilityProfile() == selected)
            (maxOf(configured.guideAid.minBodyWidthCm, configured.guideWidthCm) / 100.0).toString() else "")
        allowSteps.isChecked = prefs.allowSteps
        allowCurbs.isChecked = prefs.allowRaisedCurbs
        allowUnknown.isChecked = prefs.allowUnknown
        clearRoute()
        refreshGuideContextText()
    }

    private fun configuredMobilityProfile(): RouteProfile? = when (host.runtime.profile.guideAid) {
        GuideAid.MANUAL_WHEELCHAIR -> RouteProfile.MANUAL_WHEELCHAIR
        GuideAid.POWER_WHEELCHAIR -> RouteProfile.POWER_WHEELCHAIR
        GuideAid.SUPPORT_CANE -> RouteProfile.SUPPORT_CANE
        GuideAid.WALKER -> RouteProfile.WALKER
        GuideAid.ON_FOOT -> null
    }

    private fun selectGraph(newGraph: RouteGraph) {
        if (graph.id != newGraph.id) RouteGuideContext.clearForGraph(graph.id)
        graph = newGraph
        val park = graph.id == CUBBON_PARK_ID
        graphLabel.text = if (park) "Cubbon Park area · Bengaluru" else graph.title
        graphDetails.text = buildString {
            append("${graph.nodes.size} connected nodes, ${graph.edges.size} pedestrian segments.")
            if (graph.example) append(" All locations and route estimates are fictional.")
            if (!graph.example) {
                append(" ${graph.edges.count { it.incline == null }} segments lack a measured slope.")
                append(" ${graph.edges.count { it.widthMeters == null }} segments lack a mapped width.")
            }
            if (graph.ignoredFeatures > 0) append(" ${graph.ignoredFeatures} unsupported or unconnected features omitted.")
            graph.dataTimestamp?.let { append(" Data timestamp $it.") }
            if (park) append(" Map © OpenStreetMap contributors, ODbL 1.0 · openstreetmap.org/copyright. The practice trip runs from the Cubbon Park/RBI Side entrance to a mapped path junction. Widths, slopes and current access require field checks.")
        }
        val choices = graph.nodes.values.map { it.choice }.sortedBy { it.lowercase() }
        suggestions(startInput, choices)
        suggestions(endInput, choices)
        suggestions(reportEdge, graph.edges.map(graph::edgeChoice))
        startInput.setText(when { park -> graph.nodes.getValue("node/9161059598").choice
            graph.example -> graph.nodes.getValue("library").choice; else -> "" }, false)
        endInput.setText(when { park -> graph.nodes.getValue("node/10272932195").choice
            graph.example -> graph.nodes.getValue("museum").choice; else -> "" }, false)
        reportEdge.setText(if (graph.example) graph.edgeChoice(graph.edges.first { it.id == "ramp-crossing" }) else "", false)
        clearEvidence()
        note.text.clear()
        confirmed.isChecked = false
        clearRoute()
        refreshReports()
        refreshGuideContextText()
        setBusy(false)
    }

    private fun clearRoute() {
        if (motion.running) stopMotion()
        if (gps.running) stopGps("Route settings changed. Plan a new route to resume GPS progress.")
        planned = null
        matcher = null
        latestMatch = null
        RouteGuideContext.clearGps(gpsOwner)
        val prompt = "Choose places and preferences, then plan a route."
        if (routeOutput.text.toString() != prompt) routeOutput.text = prompt
        routeSteps.text = ""
        stepControls.visibility = View.GONE
        showGpsText(if (graph.example) "GPS is unavailable for the synthetic example." else
            "Plan a route on the imported graph to use GPS progress.")
        updateNavigationButtons()
    }

    private fun setBusy(value: Boolean) {
        busy = value
        listOf(importButton, exampleButton, parkButton, planButton, saveReportButton, editReportButton, removeReportButton)
            .forEach { it.isEnabled = !busy }
        saveReportButton.isEnabled = !busy && !capture.running
        savedButton.isEnabled = !busy && store.hasGraph()
        savedButton.visibility = if (store.hasGraph()) View.VISIBLE else View.GONE
        exampleButton.visibility = if (graph.example) View.GONE else View.VISIBLE
        captureButton.isEnabled = !busy && !graph.example
        motionButton.isEnabled = !busy && !graph.example
        recentGuideButton.isEnabled = !busy && !graph.example && !capture.running
        clearEvidenceButton.isEnabled = !busy && !graph.example
        shareSegmentButton.isEnabled = !busy && !graph.example
        updateNavigationButtons()
    }

    private fun importDocument(uri: Uri) {
        loadGraphInBackground("Importing pedestrian graph…") {
            val bytes = host.contentResolver.openInputStream(uri)?.use(::readRouteDocument)
                ?: throw IllegalArgumentException("The selected document cannot be opened.")
            val parsed = RouteDocument.parse(bytes)
            store.saveGraph(bytes)
            parsed
        }
    }

    private fun loadSavedGraph() {
        loadGraphInBackground("Loading saved pedestrian graph…") {
            store.loadGraph() ?: throw IllegalArgumentException("No saved graph is available.")
        }
    }

    private fun loadGraphInBackground(status: String, load: () -> RouteGraph) {
        if (busy) return
        if (motion.running) stopMotion()
        if (gps.running) stopGps("GPS progress paused while loading a map.")
        capture.cancel()
        setBusy(true)
        host.status(status)
        Thread({
            val outcome = runCatching(load)
            host.runOnUiThread {
                if (!host.isDestroyed && !host.isFinishing) {
                    outcome.onSuccess {
                        selectGraph(it)
                        host.status(if (it.id == CUBBON_PARK_ID) "Map ready. Review the selected places and route preferences."
                            else "Map ready. Choose start and destination places.")
                    }.onFailure {
                        setBusy(false)
                        host.status("Could not load graph. ${it.message?.take(220) ?: "Check the OSM XML or OpenSidewalks format."}")
                    }
                }
            }
        }, "GuideAgent-route-import").start()
    }

    private fun plan() {
        val start = graph.findNode(startInput.text.toString())
        val end = graph.findNode(endInput.text.toString())
        if (start == null || end == null) {
            val message = "Choose both a start and destination from the graph using a unique name or node ID."
            routeOutput.text = message
            host.status(message)
            return
        }
        val preferences = currentPreferences() ?: return
        routeSteps.text = ""
        stepControls.visibility = View.GONE
        if (gps.running) stopGps("A new route is being planned.")
        planned = null
        matcher = null
        latestMatch = null
        updateNavigationButtons()
        hideKeyboard()
        val reports = refreshReports() ?: run {
            routeOutput.text = "Local reports are unavailable, so a route estimate cannot be calculated."
            return
        }
        val calculated = AccessibleRoutes.find(graph, start.id, end.id, preferences, reports)
        val routeSource = if (graph.example) "Synthetic example" else "Imported graph estimate"
        if (calculated == null) {
            planned = null
            matcher = null
            updateNavigationButtons()
            val message = "$routeSource. No connected route meets these preferences and active reports. Try another destination or review the selected conditions."
            routeOutput.text = message
            host.result(message, saveToHistory = true)
            host.bringIntoView(routeOutput)
            return
        }
        planned = PlannedRoute(calculated, preferences, reports)
        matcher = RouteProgressMatcher.create(graph, calculated)
        latestMatch = null
        gpsText.text = when {
            graph.example -> "GPS is unavailable for the synthetic example."
            matcher == null -> "GPS progress is unavailable along this route's mapped geometry."
            else -> "Route ready. Start GPS progress here or open Guide with this route."
        }
        updateNavigationButtons()
        val summary = "$routeSource. ${preferences.profile.title}. ${start.title} to ${end.title}, ${number(calculated.distanceMeters)} meters, ${calculated.steps.size} segments." +
            if (calculated.warnings.isNotEmpty()) " ${calculated.steps.count { it.warnings.isNotEmpty() }} segments have warnings." else ""
        val directions = calculated.steps.mapIndexed { index, step ->
            val incline = step.incline?.let { grade ->
                when {
                    grade > 0 -> "${number(grade * 100)}% uphill"
                    grade < 0 -> "${number(abs(grade) * 100)}% downhill"
                    else -> "Level grade"
                }
            } ?: "Unknown slope"
            val width = step.mappedWidthMeters?.let { " Mapped width ${number(it)} meters." } ?: ""
            "${index + 1}. ${step.edge.title}, ${graph.nodes.getValue(step.from).title} to ${graph.nodes.getValue(step.to).title}. " +
                "${number(step.edge.lengthMeters)} meters. $incline.$width Segment ${step.edge.id}." +
                if (step.warnings.isEmpty()) "" else " ${step.warnings.joinToString(". ")}."
        }
        routeOutput.text = summary
        routeSteps.text = directions.joinToString("\n\n")
        stepControls.visibility = if (directions.isEmpty()) View.GONE else View.VISIBLE
        // Keep the spoken reply short enough for practical review, with the full segment list shown above.
        val spoken = if (calculated.warnings.isNotEmpty()) "$summary Review the segment details before travel." else summary
        host.result(spoken, saveToHistory = true)
        host.bringIntoView(routeOutput)
    }

    private fun currentPreferences(): RoutePreferences? {
        val up = uphill.text.toString().replace(',', '.').toDoubleOrNull()
        val down = downhill.text.toString().replace(',', '.').toDoubleOrNull()
        val widthText = minimumWidth.text.toString().trim().replace(',', '.')
        val width = widthText.toDoubleOrNull()
        val error = when {
            up == null || down == null || !up.isFinite() || !down.isFinite() || up !in 0.0..100.0 || down !in 0.0..100.0 ->
                "Enter uphill and downhill grade percentages between 0 and 100."
            widthText.isNotBlank() && (width == null || !width.isFinite() || width !in 0.1..10.0) ->
                "Enter a clear path width between 0.1 and 10 meters, or leave the field empty."
            else -> null
        }
        if (error != null) {
            routeOutput.text = error
            host.status(error)
            return null
        }
        return RoutePreferences(profiles[profile.selectedItemPosition.coerceAtLeast(0)], up!! / 100, down!! / 100,
            allowSteps.isChecked, allowCurbs.isChecked, allowUnknown.isChecked, width)
    }

    private fun updateNavigationButtons() {
        val routeReady = !busy && planned != null && matcher != null && !graph.example
        navigationCard.visibility = if (planned != null && !graph.example) View.VISIBLE else View.GONE
        startGpsButton.isEnabled = routeReady && !gps.running
        startGuideButton.isEnabled = routeReady
        stopGpsButton.isEnabled = gps.running
        val match = latestMatch
        matchedSegmentButton.isEnabled = gps.running && match?.segmentConfident == true &&
            SystemClock.elapsedRealtime() - match.fixElapsedMillis in 0L..RouteProgressMatcher.MAX_FIX_AGE_MILLIS
    }

    private fun startGuideWithRoute() {
        val selected = planned ?: return
        if (graph.example || matcher == null || busy) return
        val selectedGraph = graph.id
        host.withPreciseLocationPermission {
            if (planned !== selected || graph.id != selectedGraph || busy) return@withPreciseLocationPermission
            hideKeyboard()
            capture.cancel()
            stopGps("GPS progress transferred to the foreground Guide.")
            if (!GuideRouteHandoff.offer(graph, selected.plan, selected.preferences, selected.reports)) {
                host.status("The selected route has no usable geometry for Guide GPS progress.")
                return@withPreciseLocationPermission
            }
            gpsText.text = "Opening camera Guide with the selected route."
            try {
                host.launchRouteGuide()
            } catch (_: RuntimeException) {
                GuideRouteHandoff.cancelPending()
                host.status("Could not open Guide. Start route progress here or retry.")
            }
        }
    }

    private fun startGps() {
        val selected = planned ?: return
        val fresh = RouteProgressMatcher.create(graph, selected.plan) ?: return
        val selectedGraph = graph.id
        host.withPreciseLocationPermission {
            if (planned !== selected || graph.id != selectedGraph || busy) return@withPreciseLocationPermission
            hideKeyboard()
            matcher = fresh
            latestMatch = null
            lastGpsAnnouncement = null
            RouteGuideContext.clearGps(gpsOwner)
            gps.start()
            updateNavigationButtons()
        }
    }

    private fun stopGps(message: String) {
        if (motionUsesGps) stopMotion()
        val wasRunning = gps.running
        gps.stop()
        latestMatch = null
        lastGpsAnnouncement = null
        RouteGuideContext.clearGps(gpsOwner)
        if (wasRunning) gpsText.text = message
        updateNavigationButtons()
        refreshGuideContextText()
    }

    private fun onGpsSignal(signal: RouteGpsSignal) {
        if (motionUsesGps) stopMotion()
        latestMatch = null
        RouteGuideContext.clearGps(gpsOwner)
        val message = when (signal) {
            RouteGpsSignal.WAITING -> "Waiting for a fresh and sufficiently accurate GPS fix."
            RouteGpsSignal.STALE -> "GPS fix is stale. Route progress is paused."
            RouteGpsSignal.PROVIDER_UNAVAILABLE -> "The device GPS provider is unavailable or turned off."
            RouteGpsSignal.PERMISSION_UNAVAILABLE -> "Precise location permission is needed for GPS route progress."
            RouteGpsSignal.INVALID_FIX -> "GPS supplied an invalid or simulated position. Progress is paused."
        }
        showGpsText(message)
        announceGps(signal.name, message)
        updateNavigationButtons()
        refreshGuideContextText()
    }

    private fun onGpsFix(fix: RouteGpsFix) {
        val active = planned ?: return
        val progress = matcher?.update(fix, SystemClock.elapsedRealtime()) ?: return
        val match = progress.match
        latestMatch = match
        if (motionUsesGps && (match == null || !match.segmentConfident ||
                active.plan.steps[match.stepIndex].edge.id != motionTarget?.segmentId)) stopMotion()
        if (match == null) {
            RouteGuideContext.clearGps(gpsOwner)
            val message = when (progress.state) {
                RouteProgressState.INACCURATE -> "GPS accuracy is insufficient. Route progress is paused."
                RouteProgressState.STALE -> "GPS fix is stale. Route progress is paused."
                RouteProgressState.OFF_ROUTE -> "GPS suggests you are outside the mapped route. Stop and review your position."
                else -> "GPS route position is unclear. Progress is paused until a consistent fix returns."
            }
            showGpsText(message)
            announceGps(progress.state.name, message)
            updateNavigationButtons()
            refreshGuideContextText()
            return
        }

        val step = active.plan.steps[match.stepIndex]
        val now = System.currentTimeMillis()
        val report = active.reports.guideReport(step.edge.id, now)
        val hazard = report?.let { RouteGuideHazard.fromReport(it, now) }
        val next = active.plan.steps.getOrNull(match.stepIndex + 1)
        if (match.segmentConfident) {
            RouteGuideContext.publish(RouteGuideSnapshot(graph.id, step.edge.id, step.edge.title, active.preferences.profile,
                active.preferences.minimumWidthMeters, step.mappedWidthMeters, hazard, match.progressMeters, match.remainingMeters,
                RouteContextSource.GPS_FIX, match.accuracyMeters, match.fixElapsedMillis, heading = bearingName(match.bearingDegrees),
                nextSegmentName = next?.edge?.title, nextTurn = match.nextTurn, ownerToken = gpsOwner))
        } else RouteGuideContext.clearGps(gpsOwner)

        val nearDestination = progress.state == RouteProgressState.NEAR_DESTINATION
        val description = buildString {
            append("Estimated GPS progress ${number(match.progressMeters)} of ${number(match.totalMeters)} meters. ")
            append("About ${number(match.remainingMeters)} meters of mapped route remain. GPS accuracy approximately ${number(match.accuracyMeters)} meters.\n")
            if (nearDestination) append("Near the mapped destination. Confirm the actual destination in your surroundings.\n")
            if (match.segmentConfident) append("Estimated segment ${match.stepIndex + 1} of ${active.plan.steps.size}, ${step.edge.title}. ")
            else append("Near a mapped segment junction. The current segment is uncertain. ")
            append("Mapped path heading ${bearingName(match.bearingDegrees)}. ")
            if (next != null && match.distanceToStepEndMeters <= 30) {
                append("Next mapped segment ${next.edge.title}, about ${number(match.distanceToStepEndMeters)} meters ahead. ")
                match.nextTurn?.let { append("${it.title}. ") }
            }
            if (match.segmentConfident && hazard != null) append("Active local report on this segment. ${hazard.message}.")
            else if (step.warnings.isNotEmpty()) append("Review the recorded segment conditions.")
        }
        showGpsText(description)
        val spoken = when {
            nearDestination -> "GPS estimates you are near the mapped destination. Confirm your surroundings."
            !match.segmentConfident -> "GPS is near a mapped junction. Current segment uncertain."
            else -> "Estimated segment ${match.stepIndex + 1} of ${active.plan.steps.size}, ${step.edge.title}. " +
                "About ${number(match.remainingMeters)} meters remaining on the mapped path." +
                (hazard?.let { " Active local report. ${it.message}." } ?: "")
        }
        val announcementKey = when {
            nearDestination -> "near-destination"
            !match.segmentConfident -> "junction-${match.stepIndex}"
            else -> "segment-${match.stepIndex}"
        }
        announceGps(announcementKey, spoken)
        updateNavigationButtons()
        refreshGuideContextText()
    }

    private fun showGpsText(message: String) {
        if (gpsText.text.toString() != message) gpsText.text = message
    }

    private fun announceGps(key: String, message: String) {
        if (lastGpsAnnouncement == key) return
        lastGpsAnnouncement = key
        if (host.runtime.profile.speech) host.speak(message)
    }

    private fun useMatchedSegment() {
        val current = planned ?: return
        val match = latestMatch ?: return
        if (!gps.running || !match.segmentConfident ||
            SystemClock.elapsedRealtime() - match.fixElapsedMillis !in 0L..RouteProgressMatcher.MAX_FIX_AGE_MILLIS) {
            host.status("GPS cannot identify the current segment confidently. Choose it manually.")
            return
        }
        val edge = current.plan.steps[match.stepIndex].edge
        reportEdge.setText(graph.edgeChoice(edge), false)
        host.status("GPS-estimated segment selected. Confirm the actual segment before contributing a report.")
    }

    private fun shareSegment() {
        if (graph.example) {
            host.status("Choose an imported real map before sharing a Guide advisory.")
            return
        }
        val edge = selectedReportEdge() ?: return
        val preferences = currentPreferences() ?: return
        val reports = refreshReports() ?: return
        val report = reports.guideReport(edge.id, System.currentTimeMillis())
        if (gps.running) stopGps("GPS progress paused for the shared Guide advisory.")
        val now = System.currentTimeMillis()
        RouteGuideContext.publish(RouteGuideSnapshot(graph.id, edge.id, edge.title, preferences.profile,
            preferences.minimumWidthMeters, graph.mappedWidth(edge), report?.let { RouteGuideHazard.fromReport(it, now) },
            null, null, RouteContextSource.MANUAL_SELECTION, null, SystemClock.elapsedRealtime()))
        refreshGuideContextText()
        host.status("Selected segment advisory shared locally with Guide for ten minutes.")
    }

    private fun clearGuideContext() {
        if (gps.running) stopGps("GPS progress stopped.")
        RouteGuideContext.clear()
        refreshGuideContextText()
        host.status("Shared Guide route advisory cleared.")
    }

    private fun refreshGuideContextText() {
        val current = RouteGuideContext.snapshot()
        val text = when {
            current == null -> "No route advisory shared with Guide."
            current.source == RouteContextSource.MANUAL_SELECTION -> "Guide advisory for selected segment ${current.segmentId}." +
                (current.reportedHazard?.let { " ${it.message}." } ?: "")
            else -> "GPS-estimated segment ${current.segmentId} is temporarily available as a Guide advisory."
        }
        if (guideContextText.text.toString() != text) guideContextText.text = text
    }

    private fun captureObservation() {
        if (capture.running) {
            clearEvidence()
            host.status("Camera observation cancelled.")
            return
        }
        if (graph.example) return
        val edge = selectedReportEdge() ?: return
        val target = EvidenceTarget(graph.id, edge.id)
        host.withPermission(Manifest.permission.CAMERA) {
            if (!targetCurrent(target)) return@withPermission
            clearEvidence()
            captureTarget = target
            hideKeyboard()
            host.status("Capturing one view of the selected segment.")
            capture.start(front = false)
        }
    }

    private fun onCameraObservation(result: Result<SceneSnapshot>) {
        val target = captureTarget ?: return
        captureTarget = null
        if (!targetCurrent(target)) return
        result.fold(onSuccess = { scene -> attachObservation(target, routeEvidence(scene)) }, onFailure = {
            host.status("Camera observation unavailable. You can enter a personally confirmed report manually.")
        })
    }

    private fun attachGuideObservation() {
        if (graph.example) return
        val edge = selectedReportEdge() ?: return
        val recent = RecentGuideScene.recent(SystemClock.elapsedRealtime())
        if (recent == null) {
            host.status("No recent Guide observation is available from the last eight seconds.")
            return
        }
        clearEvidence()
        attachObservation(EvidenceTarget(graph.id, edge.id), routeEvidence(recent.snapshot))
    }

    private fun attachObservation(target: EvidenceTarget, observation: RouteReportEvidence) {
        if (!targetCurrent(target)) return
        pendingEvidence = PendingEvidence(target, observation)
        confirmed.isChecked = false
        renderEvidence()
        host.result("Observation attached to the selected segment. Review the detected objects and confirm the actual path condition.\n${observation.summary}",
            speak = host.runtime.profile.speech)
    }

    private fun targetCurrent(target: EvidenceTarget): Boolean = graph.id == target.graphId &&
        graph.findEdge(reportEdge.text.toString())?.id == target.segmentId

    private fun clearEvidence() {
        stopMotion()
        captureTarget = null
        if (capture.running) capture.cancel()
        pendingEvidence = null
        confirmed.isChecked = false
        renderEvidence()
    }

    private fun renderEvidence() {
        val evidence = pendingEvidence?.observation
        evidenceText.text = if (evidence == null) "No observation attached." else {
            val origin = evidence.source.title
            "$origin, ${date(evidence.capturedAtMillis)}.\n${evidence.summary}"
        }
    }

    private fun refreshReports(): List<RouteReport>? {
        exchange.refresh()
        val reports = try {
            store.reports(graph.id)
        } catch (_: Exception) {
            reportsText.text = "Local reports are unavailable. Route planning needs access to saved reports."
            host.status(reportsText.text.toString())
            return null
        }
        reportsText.text = if (reports.isEmpty()) "No active reports for this graph." else buildString {
            append("${reports.size} active confirmed report${if (reports.size == 1) "" else "s"}.")
            reports.sortedBy { it.expiresAt }.forEach { report ->
                val title = graph.findEdge(report.edgeId)?.let(graph::edgeChoice) ?: report.edgeId
                append("\n\n$title\n${report.kind.title}. Expires ${date(report.expiresAt)}.")
                if (report.note.isNotBlank()) append(" ${report.note}")
                report.evidence?.let { evidence ->
                    val origin = evidence.source.title
                    append("\n$origin observation on ${date(evidence.capturedAtMillis)}.\n${evidence.summary}")
                }
            }
        }
        return reports
    }

    private fun selectedReportEdge(): RouteEdge? {
        val edge = graph.findEdge(reportEdge.text.toString())
        if (edge == null) host.status("Choose a segment by its ID or description.")
        return edge
    }

    private fun startMotion() {
        if (motion.running) { stopMotion(); host.status("Chair motion observation cancelled."); return }
        if (graph.example || busy) return
        if (gps.running) {
            val match = latestMatch
            if (match == null || !match.segmentConfident ||
                SystemClock.elapsedRealtime() - match.fixElapsedMillis !in 0L..RouteProgressMatcher.MAX_FIX_AGE_MILLIS) {
                host.status("Waiting for an unambiguous GPS segment. Stop GPS to select a segment manually.")
                return
            }
            useMatchedSegment()
        }
        val edge = selectedReportEdge() ?: return
        clearEvidence()
        motionTarget = EvidenceTarget(graph.id, edge.id)
        motionUsesGps = gps.running
        motionButton.text = "Cancel wheelchair motion observation"
        host.status("Observing chair motion on ${edge.title} for up to 15 seconds.")
        motion.start()
    }

    private fun stopMotion() {
        motion.stop()
        motionTarget = null
        motionUsesGps = false
        motionButton.text = "Observe wheelchair motion"
    }

    private fun onMotion(candidate: SurfaceSuggestion?, message: String) {
        val target = motionTarget
        val match = latestMatch
        val located = !motionUsesGps || gps.running && match != null && match.segmentConfident &&
            SystemClock.elapsedRealtime() - match.fixElapsedMillis in 0L..RouteProgressMatcher.MAX_FIX_AGE_MILLIS
        stopMotion()
        if (candidate == null || target == null || !targetCurrent(target) || !located) {
            host.status(if (located) message else "The map match changed. No suggestion was attached.")
            return
        }
        val observedAt = System.currentTimeMillis() - (SystemClock.elapsedRealtime() - candidate.centreMs)
        reportKind.setSelection(reportKinds.indexOf(candidate.kind))
        pendingEvidence = PendingEvidence(target, RouteReportEvidence(RouteEvidenceSource.CHAIR_MOTION, observedAt, message))
        confirmed.isChecked = false
        renderEvidence()
        host.result("$message Confirm the segment and condition yourself before saving.")
    }

    private val RouteEvidenceSource.title: String get() = when (this) {
        RouteEvidenceSource.CAMERA -> "Camera"
        RouteEvidenceSource.GUIDE -> "Guide"
        RouteEvidenceSource.CHAIR_MOTION -> "Wheelchair motion"
    }

    private fun saveReport() {
        val edge = selectedReportEdge() ?: return
        if (!confirmed.isChecked) {
            host.status("Confirm that you personally observed the condition before saving the report.")
            return
        }
        val now = System.currentTimeMillis()
        val evidence = pendingEvidence?.takeIf { targetCurrent(it.target) }?.observation
        val report = RouteReport(edge.id, reportKinds[reportKind.selectedItemPosition], note.text.toString().trim(), now,
            now + expiryDays[expiry.selectedItemPosition] * dayMillis, evidence)
        try {
            store.saveReport(graph.id, report, now)
            clearEvidence()
            clearRoute()
            refreshReports()
            RouteGuideContext.updateReport(graph.id, edge.id, store.reports(graph.id, now).guideReport(edge.id, now), now)
            refreshGuideContextText()
            host.result("Confirmed local report saved for ${edge.id}. Expires ${date(report.expiresAt)}.")
        } catch (_: Exception) {
            host.status("Could not save the local report. Try again.")
        }
    }

    private fun editReport() {
        val edge = selectedReportEdge() ?: return
        val own = runCatching { store.ownReports(graph.id) }.getOrElse {
            host.status("Could not read your local observations."); return
        }.filter { it.edgeId == edge.id }
        val report = own.firstOrNull { it.kind == reportKinds[reportKind.selectedItemPosition] } ?: own.firstOrNull()
        if (report == null) {
            host.status("No active report for ${edge.id}.")
            return
        }
        clearEvidence()
        reportKind.setSelection(reportKinds.indexOf(report.kind))
        note.setText(report.note)
        val days = ((report.expiresAt - report.confirmedAt) / dayMillis).toInt()
        expiry.setSelection(expiryDays.indexOf(days).takeIf { it >= 0 } ?: 1)
        pendingEvidence = report.evidence?.let { PendingEvidence(EvidenceTarget(graph.id, edge.id), it) }
        renderEvidence()
        confirmed.isChecked = false
        host.status("Report loaded. Edit its details and confirm again to save.")
    }

    private fun removeReport() {
        val edge = selectedReportEdge() ?: return
        val own = runCatching { store.ownReports(graph.id) }.getOrElse {
            host.status("Could not read your local observations."); return
        }
        if (own.none { it.edgeId == edge.id }) {
            host.status("No active report for ${edge.id}.")
            return
        }
        try {
            store.removeReport(graph.id, edge.id)
            clearEvidence()
            note.text.clear()
            clearRoute()
            refreshReports()
            val now = System.currentTimeMillis()
            RouteGuideContext.updateReport(graph.id, edge.id, store.reports(graph.id, now).guideReport(edge.id, now), now)
            refreshGuideContextText()
            host.result("Your reports for ${edge.id} were removed.")
        } catch (_: Exception) {
            host.status("Could not remove the local report. Try again.")
        }
    }

    private fun hideKeyboard() {
        val focused = host.currentFocus ?: return
        host.getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(focused.windowToken, 0)
        focused.clearFocus()
    }

    private fun number(value: Double): String = NumberFormat.getNumberInstance().apply {
        maximumFractionDigits = 1
    }.format(value)

    private fun date(millis: Long): String = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(millis))
}
