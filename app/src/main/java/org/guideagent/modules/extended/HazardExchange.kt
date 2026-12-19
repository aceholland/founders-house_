package org.guideagent.modules.extended

import org.json.JSONObject
import org.json.JSONArray
import kotlin.math.floor
import java.util.UUID

/** One first-hand observation per file. The map digest binds segment identifiers to the exact import. */
internal data class HazardPin(val graph: String, val edge: String, val kind: RouteReportKind,
                             val contributor: String, val observedHour: Long, val expiresHour: Long) {
    fun active(now: Long) = now / HOUR in observedHour until expiresHour

    fun json() = JSONObject().put("format", FORMAT).put("map", graph).put("segment", edge)
        .put("condition", kind.name).put("contributor", contributor)
        .put("observedHour", observedHour).put("expiresHour", expiresHour)

    companion object {
        const val HOUR = 3_600_000L
        private const val FORMAT = "guide-agent-hazard-1"
        private val fields = setOf("format", "map", "segment", "condition", "contributor", "observedHour", "expiresHour")

        fun read(data: JSONObject): HazardPin {
            require(data.keys().asSequence().toSet() == fields && data.getString("format") == FORMAT) {
                "Choose a Guide Agent hazard file."
            }
            fun hour(key: String): Long {
                val n = data.get(key)
                require(n is Int || n is Long) { "Invalid observation time." }
                return (n as Number).toLong().also { require(it in 1..30_000_000L) }
            }
            val graph = data.getString("map")
            val edge = data.getString("segment")
            val token = data.getString("contributor")
            require(graph.matches(Regex("[0-9a-f]{64}")) && edge.length in 1..256 && edge.none { it.isISOControl() })
            require(UUID.fromString(token).toString() == token) { "Invalid observation identifier." }
            val pin = HazardPin(graph, edge, RouteReportKind.valueOf(data.getString("condition")), token,
                hour("observedHour"), hour("expiresHour"))
            require(pin.expiresHour - pin.observedHour in 1..720) { "Observation exceeds the 30-day lifetime." }
            return pin
        }

        fun fromLocal(graph: RouteGraph, report: RouteReport, contributor: String, now: Long): HazardPin {
            require(!graph.example && graph.findEdge(report.edgeId) != null && report.activeAt(now))
            val pin = HazardPin(graph.id, report.edgeId, report.kind, contributor,
                report.confirmedAt / HOUR, report.expiresAt / HOUR)
            require(pin.active(now)) { "This observation is too close to expiry to share." }
            return read(pin.json())
        }
    }
}

internal object SharedHazards {
    const val MAX_PINS = 2_000

    fun accept(existing: List<HazardPin>, pin: HazardPin, graph: RouteGraph, ownToken: String, now: Long): List<HazardPin> {
        require(!graph.example && graph.id == pin.graph && graph.findEdge(pin.edge) != null) { "Import the same pedestrian map first." }
        require(pin.active(now)) { "The observation is expired or dated in the future." }
        require(pin.contributor != ownToken) { "This observation came from this installation." }
        val current = existing.filter { it.active(now) }
        fun matches(p: HazardPin) = p.graph == pin.graph && p.edge == pin.edge && p.kind == pin.kind && p.contributor == pin.contributor
        val prior = current.firstOrNull(::matches)
        if (prior != null && (prior.observedHour > pin.observedHour ||
                prior.observedHour == pin.observedHour && prior.expiresHour <= pin.expiresHour)) return current
        val updated = current.filterNot(::matches) + pin
        require(updated.size <= MAX_PINS) { "The exchange is full. Remove old shared observations first." }
        return updated
    }

    /** Expiry is the instant at which fewer than two distinct active contributors would remain. */
    fun corroborated(pins: List<HazardPin>, graphId: String, now: Long): List<RouteReport> =
        pins.filter { it.graph == graphId && it.active(now) }.groupBy { it.edge to it.kind }.mapNotNull { (key, group) ->
            val voters = group.groupBy { it.contributor }.map { (_, records) -> records.maxBy { it.observedHour } }
                .sortedByDescending { it.expiresHour }
            if (voters.size < 2) null else RouteReport(key.first, key.second, "Corroborated shared observation",
                voters.maxOf { it.observedHour } * HazardPin.HOUR, voters[1].expiresHour * HazardPin.HOUR)
        }
}

/** An aggregate location represents a segment's middle geometry vertex, never the observer's position. */
internal fun hazardHeatmap(graph: RouteGraph, reports: List<RouteReport>): JSONObject {
    data class Cell(val x: Int, val y: Int, val kind: RouteReportKind)
    val cells = reports.distinctBy { it.edgeId to it.kind }.mapNotNull { row ->
        val edge = graph.findEdge(row.edgeId) ?: return@mapNotNull null
        if (edge.geometry.size < 2) return@mapNotNull null
        val a = edge.geometry[(edge.geometry.size-1)/2]
        val b = edge.geometry[edge.geometry.size/2]
        val delta = (b.longitude-a.longitude+540.0)%360-180.0
        val lon = (a.longitude + delta/2 + 540.0)%360-180.0
        Cell(floor(lon*1000).toInt(), floor((a.latitude+b.latitude)*500).toInt(), row.kind)
    }.groupingBy { it }.eachCount()
    val features = JSONArray()
    cells.forEach { (cell, count) ->
        features.put(JSONObject().put("type", "Feature")
            .put("geometry", JSONObject().put("type", "Point").put("coordinates",
                JSONArray(listOf((cell.x+0.5)/1000.0, (cell.y+0.5)/1000.0))))
            .put("properties", JSONObject().put("condition", cell.kind.title).put("segments", count)))
    }
    return JSONObject().put("type", "FeatureCollection").put("features", features)
        .put("description", "Corroborated segment conditions grouped into 0.001 degree cells. Approximate planning data.")
        .also { if (graph.id == CUBBON_PARK_ID) it.put("attribution", "© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright") }
}
