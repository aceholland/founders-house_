package org.guideagent.modules.extended

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID
import kotlin.random.Random

class HazardExchangeTest {
    private val hour = HazardPin.HOUR
    private val now = 400000 * hour
    private val map = RouteGraph("0".repeat(64), "Test", false, listOf(RouteNode("a"), RouteNode("b")),
        listOf(RouteEdge("segment", "a", "b", 20.0, 0.0)))
    private val learner = UUID.randomUUID().toString()
    private fun pin(id: String = UUID.randomUUID().toString(), lifetime: Int = 24, kind: RouteReportKind = RouteReportKind.BUMP) =
        HazardPin.fromLocal(map, RouteReport("segment", kind, "private description", now-1500, now+lifetime*hour+1234), id, now)

    @Test fun aFileDoesNotContainNotesOrPreciseTimesAndCannotCountTwice() {
        val a = pin()
        val raw = a.json().toString()
        assertFalse(raw.contains("private description"))
        assertEquals(a, HazardPin.read(JSONObject(raw)))
        val first = SharedHazards.accept(emptyList(), a, map, learner, now)
        val duplicate = SharedHazards.accept(first, HazardPin.read(JSONObject(raw)), map, learner, now)
        assertEquals(first, duplicate)
        assertTrue(SharedHazards.corroborated(duplicate, map.id, now).isEmpty())
        val more = SharedHazards.accept(duplicate, pin(lifetime = 8), map, learner, now)
        assertEquals(RouteReportKind.BUMP, SharedHazards.corroborated(more, map.id, now).single().kind)
        assertTrue(SharedHazards.corroborated(more, map.id, now + 8*hour).isEmpty())
    }

    @Test fun rejectsWrongMapSelfUnknownSegmentExpiredOrAdditionalFields() {
        val a = pin()
        listOf(a.copy(graph = "1".repeat(64)), a.copy(edge = "unknown"), a.copy(contributor = learner),
            a.copy(expiresHour = now/hour), a.copy(observedHour = now/hour+1)).forEach { value ->
            assertThrows(IllegalArgumentException::class.java) { SharedHazards.accept(emptyList(), value, map, learner, now) }
        }
        assertThrows(IllegalArgumentException::class.java) { HazardPin.read(a.json().put("latitude", 1.0)) }
        assertThrows(IllegalArgumentException::class.java) { HazardPin.read(a.json().put("expiresHour", now/hour+1000)) }
    }

    @Test fun newerRoughnessCannotMaskAnActiveClosure() {
        val reports = listOf(RouteReport("segment", RouteReportKind.BLOCKED, "", now-4, now+500),
            RouteReport("segment", RouteReportKind.ROUGH_SURFACE, "", now-1, now+900))
        assertNull(AccessibleRoutes.find(map,"a","b", RouteProfile.MANUAL_WHEELCHAIR.preferences(), reports, now))
        assertEquals(RouteReportKind.BLOCKED, reports.guideReport("segment", now)?.kind)
        assertEquals(RouteReportKind.ROUGH_SURFACE, reports.guideReport("segment", now+600)?.kind)
    }

    @Test fun heatmapGroupsDistinctSegmentsWithoutDisclosingTheirIdsOrNotes() {
        val line = listOf(RouteCoordinate(12.93120, 77.59121), RouteCoordinate(12.93129, 77.59129))
        val first = map.edges.single().copy(geometry = line)
        val graph = RouteGraph(map.id, "Test", false, map.nodes.values.toList(), listOf(first, first.copy(id = "other")))
        val report = RouteReport(first.id, RouteReportKind.BUMP, "Personal details", now-1, now+5000)
        val data = hazardHeatmap(graph, listOf(report, report, report.copy(edgeId = "other")))
        val features = data.getJSONArray("features")
        assertEquals(1, features.length())
        val feature = features.getJSONObject(0)
        assertEquals(2, feature.getJSONObject("properties").getInt("segments"))
        val cell = feature.getJSONObject("geometry").getJSONArray("coordinates")
        assertEquals(77.5915, cell.getDouble(0), 0.0000001)
        assertEquals(12.9315, cell.getDouble(1), 0.0000001)
        assertFalse(data.toString().contains("Personal details"))
        assertFalse(data.toString().contains("other"))
    }

    @Test fun threeHundredTripsAgreeWithAnIndependentDirectedFloodFillAfterPeerClosures() {
        val random = Random(20261219)
        val nodes = (0 until 40).map { RouteNode(it.toString()) }
        val edges = (0 until 68).map { i ->
            val a = random.nextInt(nodes.size)
            val b = (a + random.nextInt(1, nodes.size)) % nodes.size
            RouteEdge("e$i", "$a", "$b", random.nextDouble(1.0, 80.0), 0.0,
                direction = RouteDirection.entries.random(random))
        }
        val graph = RouteGraph("4".repeat(64), "Fictional test graph", false, nodes, edges)
        val blocked = edges.shuffled(random).take(17).map { it.id }.toSet()
        val pins = blocked.flatMap { id -> List(2) { pin(kind = RouteReportKind.BLOCKED).copy(graph = graph.id, edge = id) } }
        val reports = SharedHazards.corroborated(pins, graph.id, now)
        assertEquals(blocked.size, reports.size)
        var reachable = 0
        repeat(300) {
            val start = nodes.random(random).id
            val end = nodes.random(random).id
            val seen = mutableSetOf(start)
            val queue = ArrayDeque(listOf(start))
            while (queue.isNotEmpty()) {
                val node = queue.removeFirst()
                for (edge in edges.filterNot { it.id in blocked }) {
                    val next = when {
                        node == edge.from && edge.direction != RouteDirection.REVERSE -> edge.to
                        node == edge.to && edge.direction != RouteDirection.FORWARD -> edge.from
                        else -> continue
                    }
                    if (seen.add(next)) queue.addLast(next)
                }
            }
            val plan = AccessibleRoutes.find(graph, start, end, RouteProfile.MANUAL_WHEELCHAIR.preferences(), reports, now)
            assertEquals(end in seen, plan != null)
            if (plan != null) { reachable++; assertTrue(plan.steps.none { it.edge.id in blocked }) }
        }
        assertTrue(reachable in 1..299)
    }
}
