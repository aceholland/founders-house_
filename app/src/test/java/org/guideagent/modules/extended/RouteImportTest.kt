package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class RouteImportTest {
    private val manual = RouteProfile.MANUAL_WHEELCHAIR.preferences()

    @Test fun osmXmlRetainsWayGeometryAndUsesActualNodeConnectivity() {
        val graph = RouteDocument.parse(
            """<osm version="0.6">
                <node id="1" lat="12.0" lon="77.0"><tag k="name" v="Library"/></node>
                <node id="2" lat="12.0" lon="77.0005"/>
                <node id="3" lat="12.0" lon="77.001"><tag k="barrier" v="kerb"/><tag k="kerb" v="lowered"/></node>
                <node id="4" lat="12.001" lon="77.001"><tag k="name" v="Museum"/><tag k="kerb" v="flush"/></node>
                <way id="10"><nd ref="1"/><nd ref="2"/><nd ref="3"/><tag k="highway" v="footway"/>
                    <tag k="footway" v="sidewalk"/><tag k="incline" v="4%"/><tag k="width" v="125 cm"/></way>
                <way id="11"><nd ref="3"/><nd ref="4"/><tag k="highway" v="footway"/>
                    <tag k="footway" v="crossing"/><tag k="incline" v="0"/><tag k="width" v="1.2"/>
                    <tag k="oneway:foot" v="yes"/></way>
                <way id="12"><nd ref="1"/><nd ref="99"/><tag k="highway" v="footway"/></way>
            </osm>""".trimIndent().toByteArray()
        )
        assertEquals("node/1", graph.findNode("Library")!!.id)
        assertEquals("node/4", graph.findNode("Museum")!!.id)
        assertEquals(3, graph.nodes.size)
        assertEquals(2, graph.edges.size)
        assertEquals(1, graph.ignoredFeatures)
        val first = graph.edges.first()
        assertEquals(3, first.geometry.size)
        assertEquals(0.04, first.incline!!, 0.0001)
        assertEquals(1.25, first.widthMeters!!, 0.0001)
        val route = AccessibleRoutes.find(graph, "node/1", "node/4", manual.copy(minimumWidthMeters = 1.0))!!
        assertEquals(2, route.steps.size)
        assertNotNull(RouteProgressMatcher.create(graph, route))
        assertNull(AccessibleRoutes.find(graph, "node/4", "node/1", manual))
    }

    @Test fun geometricallyCrossingOsmWaysDoNotConnectWithoutSharedNodeIds() {
        val graph = RouteDocument.parse("""<osm version="0.6">
            <node id="1" lat="0" lon="-0.001"/><node id="2" lat="0" lon="0.001"/>
            <node id="3" lat="-0.001" lon="0"/><node id="4" lat="0.001" lon="0"/>
            <way id="10"><nd ref="1"/><nd ref="2"/><tag k="highway" v="footway"/><tag k="incline" v="0"/></way>
            <way id="11"><nd ref="3"/><nd ref="4"/><tag k="highway" v="footway"/><tag k="incline" v="0"/></way>
            </osm>""".trimIndent().toByteArray())
        assertNull(AccessibleRoutes.find(graph, "node/1", "node/4", manual))
    }

    @Test(expected = IllegalArgumentException::class) fun osmDtdIsRejected() {
        RouteDocument.parse("""<!DOCTYPE osm [<!ENTITY unsafe SYSTEM "file:///private">]><osm/>""".toByteArray())
    }

    @Test fun combinedOpenSidewalksGeoJsonRetainsDataAndCoordinates() {
        val document = """{"type":"FeatureCollection","dataTimestamp":"2025-05-17","features":[$nodeFeatures,$edgeFeatures]}"""
        val graph = RouteDocument.parse(document.toByteArray())
        assertEquals(2, graph.nodes.size)
        assertEquals(1, graph.edges.size)
        assertEquals("2025-05-17", graph.dataTimestamp)
        assertEquals(3, graph.edges.single().geometry.size)
        assertEquals(0.03, graph.edges.single().incline!!, 0.0001)
        assertEquals(1.2, graph.edges.single().widthMeters!!, 0.0001)
        val route = AccessibleRoutes.find(graph, "n1", "n2", manual)!!
        assertNotNull(RouteProgressMatcher.create(graph, route))
    }

    @Test fun zipImportsSeparateOpenSidewalksNodeAndEdgeCollections() {
        val bytes = zip(
            "local.nodes.geojson" to """{"type":"FeatureCollection","features":[$nodeFeatures]}""",
            "local.edges.geojson" to """{"type":"FeatureCollection","features":[$edgeFeatures]}""",
            "local.points.geojson" to """{"type":"FeatureCollection","features":[
                {"type":"Feature","geometry":{"type":"Point","coordinates":[12,1]},"properties":{"_id":"n1","name":"Adjacent POI"}}]}"""
        )
        val graph = RouteDocument.parse(bytes)
        assertEquals("Library", graph.nodes.getValue("n1").name)
        assertEquals(1, graph.ignoredFeatures)
        assertNotNull(AccessibleRoutes.find(graph, "n1", "n2", manual))
    }

    @Test(expected = IllegalArgumentException::class) fun zipWithoutGraphCollectionsIsRejected() {
        RouteDocument.parse(zip("notes.txt" to "No graph"))
    }

    @Test fun mapAttributeUnitsAndAccessAreInterpretedConservatively() {
        assertEquals(0.07, RouteMapTags.incline("7", osmPercent = true)!!, 0.0001)
        assertEquals(0.07, RouteMapTags.incline("0.07", osmPercent = false)!!, 0.0001)
        assertEquals(1.067, RouteMapTags.width(mapOf("width" to "3' 6\""))!!, 0.001)
        assertEquals(RouteWheelchairAccess.NO, RouteMapTags.wheelchair(mapOf("barrier" to "stile")))
        assertNull(RouteMapTags.kind(mapOf("highway" to "footway", "foot" to "use_sidepath")))
    }

    private fun zip(vararg entries: Pair<String, String>): ByteArray {
        val output = ByteArrayOutputStream()
        ZipOutputStream(output).use { zip ->
            entries.forEach { (name, text) ->
                zip.putNextEntry(ZipEntry(name))
                zip.write(text.toByteArray())
                zip.closeEntry()
            }
        }
        return output.toByteArray()
    }

    private val nodeFeatures = """
        {"type":"Feature","geometry":{"type":"Point","coordinates":[77.0,12.0]},"properties":{"_id":"n1","name":"Library"}},
        {"type":"Feature","geometry":{"type":"Point","coordinates":[77.001,12.001]},"properties":{"_id":"n2","name":"Museum"}}
    """.trimIndent()

    private val edgeFeatures = """
        {"type":"Feature","geometry":{"type":"LineString","coordinates":[[77.0,12.0],[77.0005,12.0],[77.001,12.001]]},
        "properties":{"_id":"edge","_u_id":"n1","_v_id":"n2","highway":"footway","footway":"sidewalk","incline":0.03,"width":1.2}}
    """.trimIndent()
}
