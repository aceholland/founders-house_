package org.guideagent.modules.extended

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import android.content.ContextWrapper
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.FloatBuffer
import java.util.UUID
import kotlin.random.Random

/** Exercises the native APK graph and independent private stores using recorded synthetic fixtures. */
@RunWith(AndroidJUnit4::class)
class SharedMobilityAndroidTest {
    @Test fun cubbonParkPracticeTripAndThreeHundredReachabilityChecks() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val graph = ctx.assets.open("maps/cubbon_park.osm").use { RouteDocument.parse(readRouteDocument(it)) }
        assertEquals(CUBBON_PARK_ID, graph.id)
        val prefs = RouteProfile.MANUAL_WHEELCHAIR.preferences().copy(allowUnknown = true)
        val practice = AccessibleRoutes.find(graph, "node/9161059598", "node/10272932195", prefs)
        assertNotNull("practice endpoints must connect under the displayed settings", practice)
        val random = Random(1219)
        val blocked = graph.edges.shuffled(random).take(20).map { it.id }.toSet()
        val reports = blocked.map { RouteReport(it, RouteReportKind.BLOCKED, "", 1000, 10000) }
        // Independently enumerate traversable directed arcs for this wheelchair preset and flood-fill.
        val neighbors = mutableMapOf<String, MutableSet<String>>()
        for (edge in graph.edges) {
            val a = graph.nodes.getValue(edge.from)
            val b = graph.nodes.getValue(edge.to)
            if (edge.id in blocked || listOf(edge.wheelchairAccess, a.wheelchairAccess, b.wheelchairAccess).contains(RouteWheelchairAccess.NO) ||
                edge.kind == RouteKind.STEPS || a.curb.raised || b.curb.raised) continue
            val slope = edge.incline ?: 0.0
            if (edge.direction != RouteDirection.REVERSE && slope in -prefs.maxDownhill..prefs.maxUphill)
                neighbors.getOrPut(a.id) { mutableSetOf() }.add(b.id)
            if (edge.direction != RouteDirection.FORWARD && -slope in -prefs.maxDownhill..prefs.maxUphill)
                neighbors.getOrPut(b.id) { mutableSetOf() }.add(a.id)
        }
        val ids = graph.nodes.keys.toList()
        var connected = 0
        repeat(300) {
            val start = ids.random(random)
            val end = ids.random(random)
            val seen = mutableSetOf(start)
            val queue = ArrayDeque(listOf(start))
            while (queue.isNotEmpty()) for (id in neighbors[queue.removeFirst()].orEmpty()) {
                if (seen.add(id)) queue.addLast(id)
            }
            val planned = AccessibleRoutes.find(graph, start, end, prefs, reports, 5000)
            assertEquals(end in seen, planned != null)
            if (planned != null) { connected++; assertTrue(planned.steps.none { it.edge.id in blocked }) }
        }
        assertTrue(connected in 1..299)
        android.util.Log.i("GuideAgentTest", "Bengaluru: ${graph.nodes.size} nodes, ${graph.edges.size} edges, ${practice!!.steps.size} practice segments, ${practice.distanceMeters} m, $connected of 300 trips connected with 20 test closures")
    }

    @Test fun publishedSurfaceWindowsRunInThePackagedAndroidRuntime() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val data = instrumentation.context.assets.open("curbcut_feature_parity.json").bufferedReader().use { JSONObject(it.readText()) }
        val windows = data.getJSONArray("windows")
        val base = (0 until windows.length()).map { i ->
            val rows = windows.getJSONArray(i)
            SurfaceFeatures.base((0 until rows.length()).map { row ->
                val s = rows.getJSONArray(row)
                MotionAxes(s.getDouble(0), s.getDouble(1), s.getDouble(2), s.getDouble(3), s.getDouble(4), s.getDouble(5))
            })
        }
        val env = OrtEnvironment.getEnvironment()
        val bytes = instrumentation.targetContext.assets.open("curbcut_roughness.onnx").use { it.readBytes() }
        OrtSession.SessionOptions().use { options ->
            options.setIntraOpNumThreads(1)
            env.createSession(bytes, options).use { model ->
                base.forEachIndexed { i, current ->
                    val features = SurfaceFeatures.assemble(current, base.take(i), base.getOrNull(i+1))
                    OnnxTensor.createTensor(env, FloatBuffer.wrap(features), longArrayOf(1, 36)).use { tensor ->
                        model.run(mapOf("X" to tensor), setOf("probabilities")).use { outputs ->
                            val actual = (outputs[0].value as Array<*>).single() as FloatArray
                            val expected = data.getJSONArray("probabilities").getJSONArray(i)
                            actual.forEachIndexed { j, p -> assertEquals("window $i class $j", expected.getDouble(j), p.toDouble(), 0.0001) }
                        }
                    }
                }
            }
        }
    }

    @Test fun firsthandFilesCrossPrivateStoresAndAffectAPhoneGuideAndPlanner() {
        val host = InstrumentationRegistry.getInstrumentation().targetContext
        val root = File(host.cacheDir, "mobility-test-" + UUID.randomUUID()).apply { check(mkdir()) }
        val stores = (1..3).map { n ->
            val scoped = object : ContextWrapper(host) {
                override fun getNoBackupFilesDir() = File(root, n.toString()).apply { mkdirs() }
                override fun getSharedPreferences(name: String, mode: Int) =
                    host.getSharedPreferences("${root.name}-$n", Context.MODE_PRIVATE)
            }
            RouteLocalStore(scoped)
        }
        try {
            val graph = InstrumentationRegistry.getInstrumentation().context.assets.open("shared_practice.osm").use {
                RouteDocument.parse(readRouteDocument(it))
            }
            val edge = graph.edges.last()
            val now = System.currentTimeMillis()
            fun send(store: RouteLocalStore, kind: RouteReportKind): HazardPin {
                store.saveReport(graph.id, RouteReport(edge.id, kind, "Private note", now-500, now+24*HazardPin.HOUR), now)
                val file = store.exportPin(graph, edge.id, kind, now).json().toString()
                assertFalse(file.contains("Private note"))
                return HazardPin.read(JSONObject(file))
            }
            val receiver = stores[2]
            val pin = send(stores[0], RouteReportKind.BUMP)
            assertTrue(receiver.importPin(graph, pin, now))
            assertFalse(receiver.importPin(graph, pin, now))
            assertTrue(receiver.reports(graph.id, now).isEmpty())
            val second = stores[1]
            second.importPin(graph, pin, now)
            assertEquals(0, second.sharedHeatmap(graph, now).getJSONArray("features").length())
            receiver.importPin(graph, send(second, RouteReportKind.BUMP), now)
            assertEquals(2, second.peerCounts(graph.id, now)[edge.id to RouteReportKind.BUMP])
            assertEquals(1, second.sharedHeatmap(graph, now).getJSONArray("features").length())
            val reports = receiver.reports(graph.id, now)
            val prefs = RouteProfile.MANUAL_WHEELCHAIR.preferences()
            val plan = requireNotNull(AccessibleRoutes.find(graph, graph.edges.first().from, edge.to, prefs, reports, now))
            val guide = requireNotNull(GuideRouteSelection.create(graph, plan, prefs, reports))
            val mid = RouteCoordinate(0.0, 0.00076)
            val update = guide.update(RouteGpsFix(mid, 3.0, 10_000), 10_000, now, 1L)
            assertTrue(update.statusText, update.snapshot?.upcomingHazard == true)
            assertTrue(update.statusText.contains("bump", ignoreCase = true))
            for (source in stores.take(2)) receiver.importPin(graph, send(source, RouteReportKind.BLOCKED), now)
            assertNull(AccessibleRoutes.find(graph, graph.edges.first().from, edge.to, prefs, receiver.reports(graph.id, now), now))
            assertTrue(receiver.reports(graph.id, now+25*HazardPin.HOUR).isEmpty())
        } finally {
            for (n in 1..3) host.deleteSharedPreferences("${root.name}-$n")
            root.deleteRecursively()
        }
    }

}
