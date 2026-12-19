package org.guideagent.modules.extended

import android.app.AlertDialog
import android.view.View
import org.guideagent.ui.ToolActivity
import org.json.JSONObject

internal class RouteExchangePanel(private val host: ToolActivity, private val store: RouteLocalStore,
                                  private val graph: () -> RouteGraph, private val edge: () -> RouteEdge?,
                                  private val kind: () -> RouteReportKind, private val onChanged: () -> Unit) {
    private val ui = host.ui
    private val summary = ui.label("", 17, ui.primary).apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE }
    val view = ui.card().apply {
        addView(ui.label("Exchange hazard reports", 22, ui.primary, heading = true))
        addView(ui.label("Use the same map on both phones. A file shares one segment, condition, rounded times and a segment-specific contributor ID. Your own confirmed observation can corroborate another person's report. Your notes and sensor readings stay private.", 16, ui.secondary))
        addView(ui.button("Export my selected condition", false, ::export))
        addView(ui.button("Review a hazard file", false, ::chooseFile))
        addView(summary)
        addView(ui.button("Export corroborated hazard heatmap", false) {
            val selected = graph()
            val data = runCatching { store.sharedHeatmap(selected, System.currentTimeMillis()) }
                .getOrElse { host.status("Could not read shared observations."); return@button }
            if (data.getJSONArray("features").length() == 0) {
                host.status("This map has no corroborated observations with mapped geometry to export.")
                return@button
            }
            host.createDocument("application/geo+json", "guide-agent-conditions.geojson") { uri ->
                runCatching {
                    requireNotNull(host.contentResolver.openOutputStream(uri, "wt")).use { it.write(data.toString().toByteArray(Charsets.UTF_8)) }
                }.onSuccess { host.status("Saved a GeoJSON heatmap with coarse cells and condition counts.") }
                    .onFailure { host.status("Could not save the heatmap.") }
            }
        })
        addView(ui.button("Forget imported reports for this map", false) {
            val selected = graph()
            if (selected.example) return@button
            AlertDialog.Builder(host).setTitle("Forget imported reports?")
                .setMessage("This removes imported observations for this map from this phone. Your personal reports stay available.")
                .setNegativeButton("Keep reports", null).setPositiveButton("Forget") { _, _ ->
                    if (graph().id == selected.id) runCatching { store.forgetPeers(selected.id); onChanged() }
                        .onFailure { host.status("Could not remove the imported observations.") }
                }.show()
        })
    }

    fun refresh() {
        val selected = graph()
        if (selected.example) {
            summary.text = "Choose an imported map to exchange observations."
            return
        }
        val counts = runCatching { store.peerCounts(selected.id) }.getOrElse {
            summary.text = "Imported observations could not be read."
            return
        }
        val confirmed = counts.count { it.value >= 2 }
        val pending = counts.keys.filter { counts.getValue(it) == 1 }
        summary.text = buildString {
            append("$confirmed conditions have two or more contributing installations. ${pending.size} await another observation.")
            for ((id, condition) in pending.take(6)) append("\n${selected.findEdge(id)?.title ?: id} ($id) · ${condition.title}")
        }
    }

    private fun export() {
        val selected = graph()
        if (selected.example) { host.status("Import a pedestrian map before sharing a report."); return }
        val target = edge() ?: return
        val pin = runCatching { store.exportPin(selected, target.id, kind(), System.currentTimeMillis()) }
            .getOrElse { host.status(it.message ?: "Could not prepare the selected observation."); return }
        host.createDocument("application/json", "guide-agent-hazard.json") { uri ->
            runCatching {
                require(pin.active(System.currentTimeMillis()))
                val output = requireNotNull(host.contentResolver.openOutputStream(uri, "wt"))
                output.use { it.write(pin.json().toString().toByteArray(Charsets.UTF_8)) }
            }.onSuccess { host.status("Saved one confirmed observation. Transfer this file to a phone with the same map.") }
                .onFailure { host.status("Could not save the hazard file.") }
        }
    }

    private fun chooseFile() {
        val selected = graph()
        if (selected.example) { host.status("Import the matching pedestrian map first."); return }
        host.pickDocument("*/*") { uri ->
            val pin = runCatching {
                val source = requireNotNull(host.contentResolver.openInputStream(uri))
                val parsed = source.use { HazardPin.read(JSONObject(readRouteBytes(it, 4096).toString(Charsets.UTF_8))) }
                require(parsed.graph == selected.id && selected.findEdge(parsed.edge) != null) { "This file needs the same pedestrian map on both phones." }
                require(parsed.active(System.currentTimeMillis())) { "This observation is expired or dated in the future." }
                parsed
            }.getOrElse { host.status(it.message?.take(160) ?: "Could not open this hazard file."); return@pickDocument }
            AlertDialog.Builder(host).setTitle("Review shared observation")
                .setMessage("${selected.findEdge(pin.edge)?.title} (${pin.edge})\n${pin.kind.title}\n\nImport files from people you trust. Repeat copies count once. Two contributing installations are needed for a shared route warning.")
                .setNegativeButton("Cancel", null).setPositiveButton("Import observation") { _, _ ->
                    if (graph().id == selected.id) runCatching { store.importPin(selected, pin, System.currentTimeMillis()) }
                        .onSuccess { changed ->
                            if (changed) onChanged()
                            host.status(if (changed) "Observation imported." else "This observation already counts. No vote was added.")
                        }.onFailure { host.status(it.message?.take(160) ?: "Could not import the observation.") }
                }.show()
        }
    }
}
