package org.guideagent.modules.extended

import org.xml.sax.Attributes
import org.xml.sax.InputSource
import org.xml.sax.SAXException
import org.xml.sax.helpers.DefaultHandler
import java.io.StringReader
import javax.xml.parsers.SAXParserFactory

/** Builds an offline pedestrian graph from an OSM XML export using exact shared OSM node IDs. */
internal object RouteOsmXml {
    private data class SourceNode(val point: RouteCoordinate, val tags: MutableMap<String, String> = linkedMapOf())
    private data class SourceWay(val id: String, val refs: MutableList<String> = mutableListOf(),
                                 val tags: MutableMap<String, String> = linkedMapOf())
    private data class PathWay(val way: SourceWay, val kind: RouteKind, val direction: RouteDirection)

    fun parse(bytes: ByteArray, text: String = bytes.toString(Charsets.UTF_8).removePrefix("\uFEFF")): RouteGraph {
        require(bytes.isNotEmpty() && bytes.size <= MAX_ROUTE_FILE_BYTES) { "Choose an OSM XML export up to 8 MB." }
        require(!text.contains("<!DOCTYPE", ignoreCase = true) && !text.contains("<!ENTITY", ignoreCase = true)) {
            "OSM XML documents with DTDs or external entities are unsupported."
        }
        val handler = OsmReader()
        val factory = SAXParserFactory.newInstance()
        factory.isNamespaceAware = false
        runCatching { factory.setFeature("http://xml.org/sax/features/external-general-entities", false) }
        runCatching { factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false) }
        val reader = factory.newSAXParser().xmlReader
        reader.contentHandler = handler
        reader.entityResolver = org.xml.sax.EntityResolver { _, _ -> throw SAXException("External XML entities are unsupported.") }
        reader.parse(InputSource(StringReader(text)))
        require(handler.osmRoot) { "Expected an OSM XML document containing nodes and ways." }

        val paths = handler.ways.mapNotNull { way ->
            val kind = RouteMapTags.kind(way.tags) ?: return@mapNotNull null
            val direction = RouteMapTags.direction(way.tags) ?: return@mapNotNull null
            if (way.refs.size < 2 || way.refs.any { it !in handler.nodes }) return@mapNotNull null
            PathWay(way, kind, direction)
        }
        require(paths.isNotEmpty()) { "The OSM export has no complete supported pedestrian ways." }
        val occurrences = mutableMapOf<String, Int>()
        paths.forEach { path -> path.way.refs.forEach { ref -> occurrences[ref] = (occurrences[ref] ?: 0) + 1 } }

        val edges = mutableListOf<RouteEdge>()
        for ((way, kind, direction) in paths) {
            val refs = way.refs
            val split = mutableListOf(0)
            for (index in 1 until refs.lastIndex) {
                val node = handler.nodes.getValue(refs[index])
                if ((occurrences[refs[index]] ?: 0) > 1 || isNamedOrTagged(node.tags)) split.add(index)
            }
            if (refs.first() == refs.last() && split.size == 1 && refs.size > 2) split.add(refs.size / 2)
            split.add(refs.lastIndex)
            for ((start, end) in split.zipWithNext()) {
                val geometry = refs.subList(start, end + 1).map { handler.nodes.getValue(it).point }
                val length = geometry.zipWithNext().sumOf { (first, last) -> first.distanceTo(last) }
                if (length <= 0) continue
                val id = "way/${way.id}/$start-$end"
                edges.add(RouteEdge(id, nodeId(refs[start]), nodeId(refs[end]), length,
                    RouteMapTags.incline(way.tags["incline"], osmPercent = true), kind, way.tags["name"]?.take(120),
                    way.tags["surface"], direction, geometry, RouteMapTags.width(way.tags), RouteMapTags.wheelchair(way.tags)))
                require(edges.size <= MAX_ROUTE_FEATURES) { "Choose a smaller OSM pedestrian graph." }
            }
        }
        require(edges.isNotEmpty()) { "The OSM export contains no connected, measurable pedestrian segments." }

        val names = mutableMapOf<String, MutableSet<String>>()
        val referenced = mutableSetOf<String>()
        edges.forEach { edge ->
            referenced.add(edge.from)
            referenced.add(edge.to)
            edge.name?.let { name ->
                names.getOrPut(edge.from) { linkedSetOf() }.add(name)
                names.getOrPut(edge.to) { linkedSetOf() }.add(name)
            }
        }
        val nodes = referenced.map { id ->
            val node = handler.nodes.getValue(id.removePrefix("node/"))
            val wayNames = names[id].orEmpty()
            val name = node.tags["name"]?.take(120) ?: when {
                wayNames.size > 1 -> wayNames.take(2).joinToString(" / ").take(120)
                wayNames.size == 1 -> "Along ${wayNames.first()}".take(120)
                else -> null
            }
            RouteNode(id, name, RouteMapTags.curb(node.tags), node.point.locationLabel(), node.point,
                RouteMapTags.width(node.tags), RouteMapTags.wheelchair(node.tags))
        }
        return RouteGraph(RouteDocument.id(bytes), "Imported OSM pedestrian graph", false, nodes, edges,
            handler.ways.size - paths.size, handler.timestamp?.take(80))
    }

    private fun nodeId(ref: String): String = "node/$ref"

    private fun isNamedOrTagged(tags: Map<String, String>): Boolean = tags.keys.any {
        it in setOf("name", "barrier", "kerb", "width", "maxwidth:physical", "wheelchair")
    }

    private class OsmReader : DefaultHandler() {
        val nodes = linkedMapOf<String, SourceNode>()
        val ways = mutableListOf<SourceWay>()
        private val wayIds = mutableSetOf<String>()
        private var activeNode: SourceNode? = null
        private var activeWay: SourceWay? = null
        private var references = 0
        var timestamp: String? = null
        var osmRoot = false

        override fun startElement(uri: String?, localName: String?, qName: String?, atts: Attributes) {
            when (qName) {
                "osm" -> osmRoot = true
                "meta" -> timestamp = atts.getValue("osm_base")
                "node" -> {
                    val id = identifier(atts.getValue("id"))
                    val lat = requireNotNull(atts.getValue("lat")?.toDoubleOrNull()) { "OSM node is missing latitude." }
                    val lon = requireNotNull(atts.getValue("lon")?.toDoubleOrNull()) { "OSM node is missing longitude." }
                    val node = SourceNode(RouteCoordinate(lat, lon))
                    require(nodes.put(id, node) == null) { "Duplicate OSM node ID $id." }
                    activeNode = node
                    require(nodes.size + ways.size <= MAX_ROUTE_FEATURES) { "Choose a smaller OSM export." }
                }
                "way" -> {
                    val id = identifier(atts.getValue("id"))
                    require(wayIds.add(id)) { "Duplicate OSM way ID $id." }
                    val way = SourceWay(id)
                    ways.add(way)
                    activeWay = way
                    require(nodes.size + ways.size <= MAX_ROUTE_FEATURES) { "Choose a smaller OSM export." }
                }
                "nd" -> activeWay?.let { way ->
                    way.refs.add(identifier(atts.getValue("ref")))
                    require(++references <= MAX_ROUTE_FEATURES * 6) { "Choose a smaller OSM export." }
                }
                "tag" -> {
                    val key = atts.getValue("k") ?: return
                    val value = atts.getValue("v")?.trim()?.takeIf { it.isNotEmpty() } ?: return
                    (activeNode?.tags ?: activeWay?.tags)?.put(key, value)
                }
            }
        }

        override fun endElement(uri: String?, localName: String?, qName: String?) {
            when (qName) {
                "node" -> activeNode = null
                "way" -> activeWay = null
            }
        }

        private fun identifier(value: String?): String {
            require(value != null && value.toLongOrNull() != null) { "Invalid OSM node or way identifier." }
            return value
        }
    }
}
