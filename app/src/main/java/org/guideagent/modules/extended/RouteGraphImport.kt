package org.guideagent.modules.extended

import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.security.MessageDigest
import java.util.Locale
import java.util.zip.ZipInputStream

internal object RouteDocument {
    fun parse(bytes: ByteArray): RouteGraph {
        require(bytes.isNotEmpty() && bytes.size <= MAX_ROUTE_FILE_BYTES) { "Choose a non-empty map file up to 8 MB." }
        if (bytes.size >= 4 && bytes[0] == 0x50.toByte() && bytes[1] == 0x4b.toByte()) {
            return RouteGeoJson.parseArchive(bytes)
        }
        val text = bytes.toString(Charsets.UTF_8).removePrefix("\uFEFF").trimStart()
        return if (text.startsWith('<')) RouteOsmXml.parse(bytes, text) else RouteGeoJson.parse(bytes)
    }

    fun id(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes)
        .joinToString("") { "%02x".format(it) }
}

internal fun RouteCoordinate.locationLabel(): String = String.format(Locale.US, "%.6f, %.6f", latitude, longitude)

/** Reads connected OpenSidewalks points and lines from a single collection or separate collections in a ZIP. */
internal object RouteGeoJson {
    private const val MAX_ARCHIVE_EXPANDED_BYTES = 24 * 1024 * 1024
    private const val MAX_ARCHIVE_ENTRIES = 128

    private data class Collection(val name: String, val root: JSONObject) {
        val features: JSONArray = root.getJSONArray("features")
        val role: String? = name.substringAfterLast('/').lowercase(Locale.ROOT)
            .split('.', '-', '_').firstOrNull { it == "nodes" || it == "edges" }
    }

    fun parse(bytes: ByteArray): RouteGraph {
        require(bytes.isNotEmpty() && bytes.size <= MAX_ROUTE_FILE_BYTES) { "Choose a graph file up to 8 MB." }
        val root = JSONObject(bytes.toString(Charsets.UTF_8).removePrefix("\uFEFF"))
        require(root.optString("type") == "FeatureCollection") { "Expected OpenSidewalks GeoJSON or OSM XML." }
        return build(bytes, listOf(Collection("", root)))
    }

    fun parseArchive(bytes: ByteArray): RouteGraph {
        val collections = mutableListOf<Collection>()
        var expanded = 0
        var entries = 0
        ZipInputStream(ByteArrayInputStream(bytes)).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                require(++entries <= MAX_ARCHIVE_ENTRIES) { "Choose a ZIP with at most $MAX_ARCHIVE_ENTRIES entries." }
                val entryBytes = readRouteBytes(zip, MAX_ARCHIVE_EXPANDED_BYTES - expanded)
                expanded += entryBytes.size
                val name = entry.name.lowercase(Locale.ROOT)
                if (!entry.isDirectory && (name.endsWith(".geojson") || name.endsWith(".json"))) {
                    val root = JSONObject(entryBytes.toString(Charsets.UTF_8).removePrefix("\uFEFF"))
                    if (root.optString("type") == "FeatureCollection") collections.add(Collection(name, root))
                }
                zip.closeEntry()
            }
        }
        require(collections.isNotEmpty()) { "The ZIP must contain OpenSidewalks GeoJSON node and edge collections." }
        return build(bytes, collections)
    }

    private fun build(bytes: ByteArray, collections: List<Collection>): RouteGraph {
        val total = collections.sumOf { it.features.length() }
        require(total in 1..MAX_ROUTE_FEATURES) { "Choose a graph with at most $MAX_ROUTE_FEATURES GeoJSON features." }
        val nodes = linkedMapOf<String, RouteNode>()
        val edges = mutableListOf<RouteEdge>()
        val edgeCollections = collections.filter { it.role == "edges" }.ifEmpty { collections }
        edgeCollections.forEach { collection ->
            for (index in 0 until collection.features.length()) {
                val feature = collection.features.getJSONObject(index)
                require(feature.optString("type") == "Feature") { "Invalid GeoJSON feature at item ${index + 1}." }
                val geometry = feature.optJSONObject("geometry") ?: continue
                if (geometry.optString("type") != "LineString") continue
                readEdge(feature.optJSONObject("properties") ?: JSONObject(), geometry)?.let(edges::add)
            }
        }
        require(edges.isNotEmpty()) { "The document has no supported pedestrian LineString edges." }

        val referenced = edges.flatMap { listOf(it.from, it.to) }.toSet()
        val nodeCollections = collections.filter { it.role == "nodes" }.ifEmpty { collections }
        nodeCollections.forEach { collection ->
            for (index in 0 until collection.features.length()) {
                val feature = collection.features.getJSONObject(index)
                require(feature.optString("type") == "Feature") { "Invalid GeoJSON feature at item ${index + 1}." }
                val geometry = feature.optJSONObject("geometry") ?: continue
                if (geometry.optString("type") != "Point") continue
                val tags = (feature.optJSONObject("properties") ?: JSONObject()).tags()
                val id = tags["_id"] ?: continue
                if (id !in referenced) continue
                val point = coordinate(geometry.getJSONArray("coordinates"))
                val node = RouteNode(id, tags["name"]?.take(120), RouteMapTags.curb(tags), point.locationLabel(), point,
                    RouteMapTags.width(tags), RouteMapTags.wheelchair(tags))
                require(nodes.put(id, node) == null) { "Duplicate graph node ID $id." }
            }
        }
        require(referenced.all { it in nodes }) { "A path references a missing Point node. Import the matching node and edge collections together." }
        val timestamp = collections.firstNotNullOfOrNull { it.root.tags()["dataTimestamp"]?.take(80) }
        return RouteGraph(RouteDocument.id(bytes), "Imported OpenSidewalks graph", false, nodes.values.toList(), edges,
            total - nodes.size - edges.size, timestamp)
    }

    private fun readEdge(properties: JSONObject, geometry: JSONObject): RouteEdge? {
        val tags = properties.tags()
        val kind = RouteMapTags.kind(tags) ?: return null
        val direction = RouteMapTags.direction(tags) ?: return null
        val id = requireNotNull(tags["_id"]) { "Missing _id on a pedestrian segment." }
        val from = requireNotNull(tags["_u_id"]) { "Segment $id is missing _u_id." }
        val to = requireNotNull(tags["_v_id"]) { "Segment $id is missing _v_id." }
        val coordinates = geometry.getJSONArray("coordinates")
        require(coordinates.length() >= 2) { "Segment $id needs at least two points." }
        val points = (0 until coordinates.length()).map { coordinate(coordinates.getJSONArray(it)) }
        val calculatedLength = points.zipWithNext().sumOf { (first, second) -> first.distanceTo(second) }
        require(calculatedLength > 0) { "Segment $id has no measurable geometry." }
        val length = if (properties.isNull("length")) calculatedLength else properties.getDouble("length")
        require(length.isFinite() && length > 0) { "Segment $id has an invalid length." }
        val inclineText = tags["incline"]
        val incline = RouteMapTags.incline(inclineText, osmPercent = false)
        if (inclineText != null && inclineText !in setOf("up", "down", "unknown")) {
            require(incline != null) { "Segment $id has an invalid incline." }
        }
        return RouteEdge(id, from, to, length, incline, kind, tags["name"]?.take(120), tags["surface"], direction,
            points, RouteMapTags.width(tags), RouteMapTags.wheelchair(tags))
    }

    private fun coordinate(array: JSONArray): RouteCoordinate = RouteCoordinate(array.getDouble(1), array.getDouble(0))

    private fun JSONObject.tags(): Map<String, String> = buildMap {
        val keys = this@tags.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            if (!this@tags.isNull(key)) {
                val value = this@tags.get(key)
                if (value is String || value is Number || value is Boolean) {
                    value.toString().trim().takeIf { it.isNotEmpty() }?.let { put(key, it) }
                }
            }
        }
    }
}
