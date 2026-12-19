package org.guideagent.modules.extended

import android.net.Uri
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
import org.guideagent.ui.ToolActivity
import java.text.DateFormat
import java.text.NumberFormat
import java.util.Date
import kotlin.math.abs
import kotlin.math.roundToInt

internal fun buildRoutePanel(host: ToolActivity): LinearLayout = RoutePanel(host).view

private class RoutePanel(private val host: ToolActivity) {
    private val ui = host.ui
    private val store = RouteLocalStore(host)
    private var graph = syntheticRouteGraph()
    private var busy = false
    private val dayMillis = 24 * 60 * 60 * 1000L
    private val expiryDays = listOf(1, 7, 30)
    private val reportKinds = RouteReportKind.entries
    private val profiles = RouteProfile.entries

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
    private val allowSteps = ui.checkBox("Allow steps", false)
    private val allowCurbs = ui.checkBox("Allow raised or rolled curbs", false)
    private val allowUnknown = ui.checkBox("Include paths with unknown slope or crossing curb details", false)
    private val routeOutput = ui.label("Choose places and preferences to plan.", 18, ui.primary).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        setTextIsSelectable(true)
    }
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

    private val importButton = ui.button("Import local GeoJSON", true) {
        host.pickDocument("*/*", ::importDocument)
    }
    private val savedButton = ui.button("Use saved imported graph", false) { loadSavedGraph() }
    private val exampleButton = ui.button("Use synthetic example", false) { selectGraph(syntheticRouteGraph()) }
    private val planButton = ui.button("Plan accessible route", true) { plan() }
    private val saveReportButton = ui.button("Save confirmed report", true) { saveReport() }
    private val editReportButton = ui.button("Load selected report to edit", false) { editReport() }
    private val removeReportButton = ui.button("Remove report for selected segment", false) { removeReport() }

    init {
        val sourceCard = ui.card()
        sourceCard.addView(graphLabel)
        sourceCard.addView(graphDetails)
        sourceCard.addView(importButton)
        sourceCard.addView(savedButton)
        sourceCard.addView(exampleButton)
        sourceCard.addView(ui.label("Import a local WGS84 GeoJSON FeatureCollection with Point nodes and LineString pedestrian edges together. Nodes need properties._id. Edges need _id, _u_id, _v_id and highway, such as footway or steps. Optional fields include name, footway=crossing, incline as rise/run (0.05 = 5%), length in meters, surface, and curb type in node kerb. Combine separate node and edge files before import. Limit 8 MB or 20,000 features.", 16, ui.secondary))
        ui.addBlock(view, sourceCard)

        val planCard = ui.card()
        planCard.addView(ui.label("Plan a trip", 22, ui.primary, heading = true))
        planCard.addField("Start place or node ID", startInput)
        planCard.addField("Destination place or node ID", endInput)
        planCard.addField("Mobility profile", profile)
        planCard.addView(ui.label("The profile supplies editable example preferences. Enter the maximum grades and barriers you are comfortable with.", 16, ui.secondary))
        planCard.addField("Maximum uphill grade (%)", uphill)
        planCard.addField("Maximum downhill grade (%)", downhill)
        planCard.addView(allowSteps)
        planCard.addView(allowCurbs)
        planCard.addView(allowUnknown)
        planCard.addView(planButton)
        planCard.addView(routeOutput)
        planCard.addView(ui.label("Route estimates use stored segment attributes. Conditions can change. Confirm route conditions before travel. Live navigation is unavailable.", 16, ui.secondary))
        ui.addBlock(view, planCard)

        val reportCard = ui.card()
        reportCard.addView(ui.label("Local accessibility reports", 22, ui.primary, heading = true))
        reportCard.addView(ui.label("Add a confirmed barrier or path condition for a segment. Reports stay on this device, expire automatically, and affect later route calculations.", 16, ui.secondary))
        reportCard.addField("Segment ID or description", reportEdge)
        reportCard.addField("Observed condition", reportKind)
        reportCard.addField("Expires after", expiry)
        reportCard.addField("Optional note", note)
        reportCard.addView(confirmed)
        reportCard.addView(saveReportButton)
        reportCard.addView(editReportButton)
        reportCard.addView(removeReportButton)
        reportCard.addView(reportsText)
        ui.addBlock(view, reportCard)

        expiry.setSelection(1)
        applyProfile(profiles.first())
        profile.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, child: View?, position: Int, id: Long) {
                applyProfile(profiles[position])
            }
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }
        listOf(startInput, endInput, uphill, downhill).forEach { watchText(it, ::clearRoute) }
        listOf(allowSteps, allowCurbs, allowUnknown).forEach { it.setOnCheckedChangeListener { _, _ -> clearRoute() } }
        listOf(reportEdge, note).forEach { watchText(it) { confirmed.isChecked = false } }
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
        val prefs = selected.preferences()
        uphill.setText((prefs.maxUphill * 100).roundToInt().toString())
        downhill.setText((prefs.maxDownhill * 100).roundToInt().toString())
        allowSteps.isChecked = prefs.allowSteps
        allowCurbs.isChecked = prefs.allowRaisedCurbs
        allowUnknown.isChecked = prefs.allowUnknown
        clearRoute()
    }

    private fun selectGraph(newGraph: RouteGraph) {
        graph = newGraph
        graphLabel.text = graph.title
        graphDetails.text = buildString {
            append("${graph.nodes.size} connected nodes, ${graph.edges.size} pedestrian segments.")
            if (graph.example) append(" All locations and route estimates are fictional.")
            if (graph.ignoredFeatures > 0) append(" ${graph.ignoredFeatures} unsupported or unconnected features omitted.")
            graph.dataTimestamp?.let { append(" Data timestamp $it.") }
        }
        val choices = graph.nodes.values.map { it.choice }.sortedBy { it.lowercase() }
        suggestions(startInput, choices)
        suggestions(endInput, choices)
        suggestions(reportEdge, graph.edges.map(graph::edgeChoice))
        startInput.setText(if (graph.example) graph.nodes.getValue("library").choice else "", false)
        endInput.setText(if (graph.example) graph.nodes.getValue("museum").choice else "", false)
        reportEdge.setText(if (graph.example) graph.edgeChoice(graph.edges.first { it.id == "ramp-crossing" }) else "", false)
        note.text.clear()
        confirmed.isChecked = false
        clearRoute()
        refreshReports()
        setBusy(false)
    }

    private fun clearRoute() {
        val prompt = "Choose places and preferences, then plan a route."
        if (routeOutput.text.toString() != prompt) routeOutput.text = prompt
    }

    private fun setBusy(value: Boolean) {
        busy = value
        listOf(importButton, exampleButton, planButton, saveReportButton, editReportButton, removeReportButton)
            .forEach { it.isEnabled = !busy }
        savedButton.isEnabled = !busy && store.hasGraph()
    }

    private fun importDocument(uri: Uri) {
        loadGraphInBackground("Importing pedestrian graph…") {
            val bytes = host.contentResolver.openInputStream(uri)?.use(::readRouteDocument)
                ?: throw IllegalArgumentException("The selected document cannot be opened.")
            val parsed = RouteGeoJson.parse(bytes)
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
        setBusy(true)
        host.status(status)
        Thread({
            val outcome = runCatching(load)
            host.runOnUiThread {
                if (!host.isDestroyed && !host.isFinishing) {
                    outcome.onSuccess {
                        selectGraph(it)
                        host.status("Imported graph ready. Choose start and destination nodes.")
                    }.onFailure {
                        setBusy(false)
                        host.status("Could not load graph. ${it.message?.take(220) ?: "Check the GeoJSON format."}")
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
        val up = uphill.text.toString().replace(',', '.').toDoubleOrNull()
        val down = downhill.text.toString().replace(',', '.').toDoubleOrNull()
        if (up == null || down == null || !up.isFinite() || !down.isFinite() || up !in 0.0..100.0 || down !in 0.0..100.0) {
            val message = "Enter uphill and downhill grade percentages between 0 and 100."
            routeOutput.text = message
            host.status(message)
            return
        }
        hideKeyboard()
        val preferences = RoutePreferences(profiles[profile.selectedItemPosition.coerceAtLeast(0)], up / 100, down / 100,
            allowSteps.isChecked, allowCurbs.isChecked, allowUnknown.isChecked)
        val reports = refreshReports() ?: run {
            routeOutput.text = "Local reports are unavailable, so a route estimate cannot be calculated."
            return
        }
        val calculated = AccessibleRoutes.find(graph, start.id, end.id, preferences, reports)
        val routeSource = if (graph.example) "Synthetic example" else "Imported graph estimate"
        if (calculated == null) {
            val message = "$routeSource. No connected route meets these preferences and active reports. Try another destination or review the selected conditions."
            routeOutput.text = message
            host.result(message, saveToHistory = true)
            return
        }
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
            "${index + 1}. ${step.edge.title}, ${graph.nodes.getValue(step.from).title} to ${graph.nodes.getValue(step.to).title}. " +
                "${number(step.edge.lengthMeters)} meters. $incline. Segment ${step.edge.id}." +
                if (step.warnings.isEmpty()) "" else " ${step.warnings.joinToString(". ")}."
        }
        routeOutput.text = buildString {
            append(summary)
            if (directions.isNotEmpty()) append("\n\n" + directions.joinToString("\n\n"))
        }
        // Keep the spoken reply short enough for practical review, with the full segment list shown above.
        val spoken = if (calculated.warnings.isNotEmpty()) "$summary Review the segment details before travel." else summary
        host.result(spoken, saveToHistory = true)
    }

    private fun refreshReports(): List<RouteReport>? {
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
            }
        }
        return reports
    }

    private fun selectedReportEdge(): RouteEdge? {
        val edge = graph.findEdge(reportEdge.text.toString())
        if (edge == null) host.status("Choose a segment by its ID or description.")
        return edge
    }

    private fun saveReport() {
        val edge = selectedReportEdge() ?: return
        if (!confirmed.isChecked) {
            host.status("Confirm that you personally observed the condition before saving the report.")
            return
        }
        val now = System.currentTimeMillis()
        val report = RouteReport(edge.id, reportKinds[reportKind.selectedItemPosition], note.text.toString().trim(), now,
            now + expiryDays[expiry.selectedItemPosition] * dayMillis)
        try {
            store.saveReport(graph.id, report, now)
            confirmed.isChecked = false
            clearRoute()
            refreshReports()
            host.result("Confirmed local report saved for ${edge.id}. Expires ${date(report.expiresAt)}.")
        } catch (_: Exception) {
            host.status("Could not save the local report. Try again.")
        }
    }

    private fun editReport() {
        val edge = selectedReportEdge() ?: return
        val reports = refreshReports() ?: return
        val report = reports.firstOrNull { it.edgeId == edge.id }
        if (report == null) {
            host.status("No active report for ${edge.id}.")
            return
        }
        reportKind.setSelection(reportKinds.indexOf(report.kind))
        note.setText(report.note)
        val days = ((report.expiresAt - report.confirmedAt) / dayMillis).toInt()
        expiry.setSelection(expiryDays.indexOf(days).takeIf { it >= 0 } ?: 1)
        confirmed.isChecked = false
        host.status("Report loaded. Edit its details and confirm again to save.")
    }

    private fun removeReport() {
        val edge = selectedReportEdge() ?: return
        val reports = refreshReports() ?: return
        if (reports.none { it.edgeId == edge.id }) {
            host.status("No active report for ${edge.id}.")
            return
        }
        try {
            store.removeReport(graph.id, edge.id)
            confirmed.isChecked = false
            note.text.clear()
            clearRoute()
            refreshReports()
            host.result("Local report removed for ${edge.id}.")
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
