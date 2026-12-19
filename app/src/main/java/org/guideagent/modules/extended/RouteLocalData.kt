package org.guideagent.modules.extended

import android.content.Context
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileNotFoundException
import java.io.InputStream
import java.util.UUID

internal const val MAX_ROUTE_FILE_BYTES = 8 * 1024 * 1024
internal const val MAX_ROUTE_FEATURES = 50_000
internal const val CUBBON_PARK_ID = "e9de550bb3e96b1017d4ec5c70890b4b27128d3ba0a3d3895d5c43913f986343"

internal fun readRouteDocument(input: InputStream): ByteArray = readRouteBytes(input, MAX_ROUTE_FILE_BYTES)

internal fun readRouteBytes(input: InputStream, maximumBytes: Int): ByteArray {
    val bytes = ByteArrayOutputStream()
    val buffer = ByteArray(8192)
    while (true) {
        val count = input.read(buffer)
        if (count == -1) break
        require(bytes.size() + count <= maximumBytes) { "Route document exceeds its file or archive size limit." }
        bytes.write(buffer, 0, count)
    }
    return bytes.toByteArray()
}

/** Stores the imported graph and confirmed observations privately with no cloud backup. */
internal class RouteLocalStore(context: Context) {
    private data class StoredReport(val graphId: String, val report: RouteReport)

    private val graphFile = AtomicFile(File(context.noBackupFilesDir, "accessible_route_graph.geojson"))
    private val reportFile = AtomicFile(File(context.noBackupFilesDir, "accessible_route_reports.json"))
    private val peerFile = AtomicFile(File(context.noBackupFilesDir, "shared_route_pins_v1.json"))
    private val identity = context.getSharedPreferences("route_observer", Context.MODE_PRIVATE)

    private fun contributor(graphId: String, edge: String): String {
        val root = identity.getString("local", null) ?: UUID.randomUUID().toString().also {
            check(identity.edit().putString("local", it).commit()) { "Could not retain the local contributor identity." }
        }
        // Scope the pseudonym to this segment so exported files cannot link a person's trip across edges.
        return UUID.nameUUIDFromBytes("$root/$graphId/$edge".toByteArray(Charsets.UTF_8)).toString()
    }

    fun hasGraph(): Boolean = graphFile.baseFile.exists()

    fun loadGraph(): RouteGraph? = synchronized(lock) {
        try {
            graphFile.openRead().use { RouteDocument.parse(readRouteDocument(it)) }
        } catch (_: FileNotFoundException) {
            null
        }
    }

    fun saveGraph(bytes: ByteArray) = synchronized(lock) {
        write(graphFile, bytes)
    }

    fun ownReports(graphId: String, now: Long = System.currentTimeMillis()): List<RouteReport> = synchronized(lock) {
        val recorded = readReports()
        val current = recorded.filter { it.report.activeAt(now) }
        if (current.size != recorded.size) writeReports(current)
        current.filter { it.graphId == graphId }.map { it.report }
    }

    fun reports(graphId: String, now: Long = System.currentTimeMillis()): List<RouteReport> = synchronized(lock) {
        val own = ownReports(graphId, now)
        val ownKinds = own.map { it.edgeId to it.kind }.toSet()
        own + SharedHazards.corroborated(peers(now), graphId, now).filter { (it.edgeId to it.kind) !in ownKinds }
    }

    private fun peers(now: Long): List<HazardPin> {
        val data = try { peerFile.openRead().use { readRouteBytes(it, 2 * 1024 * 1024) } }
            catch (_: FileNotFoundException) { return emptyList() }
        val rows = JSONArray(data.toString(Charsets.UTF_8))
        require(rows.length() <= SharedHazards.MAX_PINS)
        val active = (0 until rows.length()).map { HazardPin.read(rows.getJSONObject(it)) }.filter { it.active(now) }
        if (rows.length() != active.size) writePeers(active)
        return active
    }

    private fun writePeers(pins: List<HazardPin>) =
        write(peerFile, JSONArray(pins.map { it.json() }).toString().toByteArray(Charsets.UTF_8))

    /** A first-hand local observation can corroborate another installation for the same condition. */
    private fun exchangeVotes(graphId: String, now: Long): List<HazardPin> {
        val imported = peers(now).filter { it.graph == graphId }
        if (imported.isEmpty()) return emptyList()
        val externalConditions = imported.map { it.edge to it.kind }.toSet()
        val local = ownReports(graphId, now).filter { (it.edgeId to it.kind) in externalConditions }.map { report ->
            HazardPin(graphId, report.edgeId, report.kind, contributor(graphId, report.edgeId),
                report.confirmedAt / HazardPin.HOUR, report.expiresAt / HazardPin.HOUR)
        }.filter { it.active(now) }
        return imported + local
    }

    fun peerCounts(graphId: String, now: Long = System.currentTimeMillis()) = synchronized(lock) {
        exchangeVotes(graphId, now).groupBy { it.edge to it.kind }.mapValues { (_, pins) ->
            pins.distinctBy { it.contributor }.size
        }
    }

    fun sharedHeatmap(graph: RouteGraph, now: Long) = synchronized(lock) {
        hazardHeatmap(graph, SharedHazards.corroborated(exchangeVotes(graph.id, now), graph.id, now))
    }

    fun exportPin(graph: RouteGraph, edge: String, kind: RouteReportKind, now: Long): HazardPin = synchronized(lock) {
        val report = ownReports(graph.id, now).firstOrNull { it.edgeId == edge && it.kind == kind }
            ?: throw IllegalArgumentException("Save your own confirmed observation for this segment and condition first.")
        HazardPin.fromLocal(graph, report, contributor(graph.id, edge), now)
    }

    fun importPin(graph: RouteGraph, pin: HazardPin, now: Long) = synchronized(lock) {
        val previous = peers(now)
        val updated = SharedHazards.accept(previous, pin, graph, contributor(graph.id, pin.edge), now)
        if (updated != previous) writePeers(updated)
        updated != previous
    }

    fun forgetPeers(graphId: String) = synchronized(lock) {
        writePeers(peers(System.currentTimeMillis()).filterNot { it.graph == graphId })
    }

    fun saveReport(graphId: String, report: RouteReport, now: Long = System.currentTimeMillis()) = synchronized(lock) {
        require(report.activeAt(now)) { "The report has already expired." }
        val current = readReports().filter {
            it.report.activeAt(now) && (it.graphId != graphId || it.report.edgeId != report.edgeId || it.report.kind != report.kind)
        }
        writeReports(current + StoredReport(graphId, report))
    }

    fun removeReport(graphId: String, edgeId: String, now: Long = System.currentTimeMillis()) = synchronized(lock) {
        val current = readReports().filter {
            it.report.activeAt(now) && (it.graphId != graphId || it.report.edgeId != edgeId)
        }
        writeReports(current)
    }

    private fun readReports(): List<StoredReport> {
        val content = try {
            reportFile.openRead().bufferedReader().use { it.readText() }
        } catch (_: FileNotFoundException) {
            return emptyList()
        }
        val rows = JSONArray(content)
        return (0 until rows.length()).map { index ->
            val row = rows.getJSONObject(index)
            val evidence = row.optJSONObject("evidence")?.let {
                RouteReportEvidence(RouteEvidenceSource.valueOf(it.getString("source")), it.getLong("capturedAt"),
                    it.getString("summary"))
            }
            StoredReport(row.getString("graph"), RouteReport(row.getString("edge"),
                RouteReportKind.valueOf(row.getString("kind")), row.getString("note"),
                row.getLong("confirmed"), row.getLong("expires"), evidence))
        }
    }

    private fun writeReports(rows: List<StoredReport>) {
        val json = JSONArray()
        rows.forEach { row -> json.put(JSONObject().apply {
            put("graph", row.graphId)
            put("edge", row.report.edgeId)
            put("kind", row.report.kind.name)
            put("note", row.report.note)
            put("confirmed", row.report.confirmedAt)
            put("expires", row.report.expiresAt)
            row.report.evidence?.let { observation -> put("evidence", JSONObject().apply {
                put("source", observation.source.name)
                put("capturedAt", observation.capturedAtMillis)
                put("summary", observation.summary)
            }) }
        }) }
        write(reportFile, json.toString().toByteArray(Charsets.UTF_8))
    }

    private fun write(file: AtomicFile, bytes: ByteArray) {
        val output = file.startWrite()
        try {
            output.write(bytes)
            file.finishWrite(output)
        } catch (failure: Exception) {
            file.failWrite(output)
            throw failure
        }
    }

    companion object { private val lock = Any() }
}
