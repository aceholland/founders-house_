package org.guideagent.modules.extended

import android.content.Context
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileNotFoundException
import java.io.InputStream
import java.security.MessageDigest
import java.util.Locale
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

internal const val MAX_ROUTE_FILE_BYTES = 8 * 1024 * 1024
private const val MAX_ROUTE_FEATURES = 20_000

internal fun readRouteDocument(input: InputStream): ByteArray {
    val bytes = ByteArrayOutputStream()
    val buffer = ByteArray(8192)
    while (true) {
        val count = input.read(buffer)
        if (count == -1) break
        require(bytes.size() + count <= MAX_ROUTE_FILE_BYTES) { "Choose a graph file smaller than 8 MB." }
        bytes.write(buffer, 0, count)
    }
    return bytes.toByteArray()
}

/** Imports the point-and-line subset of the OpenSidewalks GeoJSON data model in one FeatureCollection. */
internal object RouteGeoJson {
    private data class Coordinate(val lon: Double, val lat: Double) {
        companion object {
            fun read(array: JSONArray): Coordinate {
                val lon = array.getDouble(0)
                val lat = array.getDouble(1)
                require(lon.isFinite() && lon in -180.0..180.0 && lat.isFinite() && lat in -90.0..90.0) {
                    "Invalid longitude or latitude in graph geometry."
                }
                return Coordinate(lon, lat)
            }
        }

        fun metersTo(other: Coordinate): Double {
            val latitudeChange = Math.toRadians(other.lat - lat)
            val longitudeChange = Math.toRadians(other.lon - lon)
            val a = sin(latitudeChange / 2).let { it * it } + cos(Math.toRadians(lat)) *
                cos(Math.toRadians(other.lat)) * sin(longitudeChange / 2).let { it * it }
            return 2 * 6_371_000 * asin(sqrt(a.coerceIn(0.0, 1.0)))
        }
    }

    private val pedestrianHighways = setOf("footway", "path", "corridor", "steps", "pedestrian", "living_street")
    private val roadHighways = setOf("primary", "secondary", "tertiary", "residential", "service", "unclassified", "road", "track")
    private val permissionTags = setOf("yes", "designated", "permissive")
    private val restrictedFoot = setOf("no", "private", "use_sidepath", "destination")

    fun parse(bytes: ByteArray): RouteGraph {
        require(bytes.isNotEmpty() && bytes.size <= MAX_ROUTE_FILE_BYTES) { "Choose a non-empty graph file smaller than 8 MB." }
        val root = JSONObject(bytes.toString(Charsets.UTF_8).removePrefix("\uFEFF"))
        require(root.optString("type") == "FeatureCollection") { "Expected a GeoJSON FeatureCollection." }
        val features = root.getJSONArray("features")
        require(features.length() in 1..MAX_ROUTE_FEATURES) { "Choose a graph with at most 20,000 features." }
        val nodes = linkedMapOf<String, RouteNode>()
        val edges = mutableListOf<RouteEdge>()
        var ignored = 0
        for (index in 0 until features.length()) {
            val feature = features.getJSONObject(index)
            require(feature.optString("type") == "Feature") { "Invalid GeoJSON feature at item ${index + 1}." }
            val properties = feature.optJSONObject("properties") ?: JSONObject()
            val geometry = feature.optJSONObject("geometry")
            if (geometry == null) {
                ignored++
                continue
            }
            when (geometry.optString("type")) {
                "Point" -> {
                    val id = properties.optionalText("_id")
                    if (id == null) {
                        ignored++
                        continue
                    }
                    val point = Coordinate.read(geometry.getJSONArray("coordinates"))
                    val curb = when (properties.optString("kerb")) {
                        "lowered" -> RouteCurb.LOWERED
                        "flush" -> RouteCurb.FLUSH
                        "rolled" -> RouteCurb.ROLLED
                        "raised" -> RouteCurb.RAISED
                        else -> if (properties.optString("barrier") == "kerb" || properties.has("kerb"))
                            RouteCurb.UNKNOWN else RouteCurb.NONE
                    }
                    val location = String.format(Locale.US, "%.6f, %.6f", point.lat, point.lon)
                    val node = RouteNode(id, properties.optionalText("name")?.take(120), curb, location)
                    require(nodes.put(id, node) == null) { "Duplicate point ID: $id" }
                }
                "LineString" -> {
                    val edge = readEdge(properties, geometry)
                    if (edge == null) ignored++ else edges.add(edge)
                }
                else -> ignored++
            }
        }
        require(nodes.isNotEmpty() && edges.isNotEmpty()) {
            "Import Point nodes and pedestrian LineString edges together in one FeatureCollection."
        }
        val referenced = edges.flatMap { listOf(it.from, it.to) }.toSet()
        val graphNodes = nodes.values.filter { it.id in referenced }
        require(referenced.all { it in nodes }) {
            "A path references a missing node. Merge the OpenSidewalks node and edge features before importing."
        }
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
        return RouteGraph(digest, "Imported local graph", false, graphNodes, edges,
            ignored + nodes.size - graphNodes.size, root.optionalText("dataTimestamp")?.take(80))
    }

    private fun readEdge(properties: JSONObject, geometry: JSONObject): RouteEdge? {
        val highway = properties.optString("highway")
        val foot = properties.optString("foot")
        if (foot in restrictedFoot || properties.optString("access") in restrictedFoot) return null
        val kind = when {
            highway == "steps" || (highway in pedestrianHighways && properties.optInt("step_count", 0) > 0) -> RouteKind.STEPS
            highway == "footway" && properties.optString("footway") == "crossing" -> RouteKind.CROSSING
            highway == "footway" && properties.optString("footway") == "sidewalk" -> RouteKind.SIDEWALK
            highway == "living_street" -> RouteKind.SHARED_ROAD
            highway == "pedestrian" -> RouteKind.PEDESTRIAN
            highway in pedestrianHighways -> RouteKind.FOOTWAY
            highway in roadHighways && foot in permissionTags -> RouteKind.SHARED_ROAD
            else -> return null
        }
        val id = properties.requiredText("_id")
        val from = properties.requiredText("_u_id")
        val to = properties.requiredText("_v_id")
        val coordinates = geometry.getJSONArray("coordinates")
        require(coordinates.length() >= 2) { "Segment $id needs at least two points." }
        var previous = Coordinate.read(coordinates.getJSONArray(0))
        var calculatedLength = 0.0
        for (index in 1 until coordinates.length()) {
            val next = Coordinate.read(coordinates.getJSONArray(index))
            calculatedLength += previous.metersTo(next)
            previous = next
        }
        val length = if (properties.isNull("length")) calculatedLength else properties.getDouble("length")
        require(length.isFinite() && length > 0) { "Segment $id has an invalid length." }
        val incline = readIncline(properties, id)
        val direction = when (properties.optString("oneway:foot")) {
            "yes", "1", "true" -> RouteDirection.FORWARD
            "-1" -> RouteDirection.REVERSE
            else -> RouteDirection.BOTH
        }
        return RouteEdge(id, from, to, length, incline, kind, properties.optionalText("name")?.take(120),
            properties.optionalText("surface"), direction)
    }

    private fun readIncline(properties: JSONObject, id: String): Double? {
        if (properties.isNull("incline")) return null
        val value = properties.get("incline").toString().trim()
        if (value == "up" || value == "down" || value == "unknown") return null
        val incline = if (value.endsWith('%')) value.dropLast(1).toDoubleOrNull()?.div(100) else value.toDoubleOrNull()
        require(incline != null && incline.isFinite()) { "Segment $id has an invalid incline." }
        return incline
    }

    private fun JSONObject.optionalText(key: String): String? = if (isNull(key)) null else
        get(key).toString().trim().takeIf { it.isNotEmpty() }

    private fun JSONObject.requiredText(key: String): String =
        requireNotNull(optionalText(key)) { "Missing $key on pedestrian graph segment." }
}

/** Stores the imported graph and confirmed observations privately with no cloud backup. */
internal class RouteLocalStore(context: Context) {
    private data class StoredReport(val graphId: String, val report: RouteReport)

    private val graphFile = AtomicFile(File(context.noBackupFilesDir, "accessible_route_graph.geojson"))
    private val reportFile = AtomicFile(File(context.noBackupFilesDir, "accessible_route_reports.json"))

    fun hasGraph(): Boolean = graphFile.baseFile.exists()

    fun loadGraph(): RouteGraph? = synchronized(lock) {
        try {
            graphFile.openRead().use { RouteGeoJson.parse(readRouteDocument(it)) }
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
            StoredReport(row.getString("graph"), RouteReport(row.getString("edge"),
                RouteReportKind.valueOf(row.getString("kind")), row.getString("note"),
                row.getLong("confirmed"), row.getLong("expires")))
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
