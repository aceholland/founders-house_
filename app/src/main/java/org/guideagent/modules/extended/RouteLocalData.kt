package org.guideagent.modules.extended

import android.content.Context
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileNotFoundException
import java.io.InputStream

internal const val MAX_ROUTE_FILE_BYTES = 8 * 1024 * 1024
internal const val MAX_ROUTE_FEATURES = 50_000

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

    fun reports(graphId: String, now: Long = System.currentTimeMillis()): List<RouteReport> = synchronized(lock) {
        val recorded = readReports()
        val current = recorded.filter { it.report.activeAt(now) }
        if (current.size != recorded.size) writeReports(current)
        current.filter { it.graphId == graphId }.map { it.report }
    }

    fun saveReport(graphId: String, report: RouteReport, now: Long = System.currentTimeMillis()) = synchronized(lock) {
        require(report.activeAt(now)) { "The report has already expired." }
        val current = readReports().filter {
            it.report.activeAt(now) && (it.graphId != graphId || it.report.edgeId != report.edgeId)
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
