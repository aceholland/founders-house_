package org.guideagent.modules.extended

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import kotlin.math.abs

class SurfaceFeaturesTest {
    @Test fun everyModelInputMatchesCurbcutsEightWindowFixture() {
        val fixture = JSONObject(javaClass.getResourceAsStream("/curbcut_feature_parity.json")!!.bufferedReader().use { it.readText() })
        val windows = fixture.getJSONArray("windows")
        val base = (0 until windows.length()).map { w ->
            val samples = windows.getJSONArray(w)
            SurfaceFeatures.base((0 until samples.length()).map { i ->
                val s = samples.getJSONArray(i)
                MotionAxes(s.getDouble(0), s.getDouble(1), s.getDouble(2), s.getDouble(3), s.getDouble(4), s.getDouble(5))
            })
        }
        base.forEachIndexed { index, values ->
            val expected = fixture.getJSONArray("features").getJSONArray(index)
            val actual = SurfaceFeatures.assemble(values, base.take(index), base.getOrNull(index + 1))
            assertEquals(expected.length(), actual.size)
            actual.forEachIndexed { i, value ->
                val wanted = expected.getDouble(i)
                assertEquals("window $index feature $i", wanted, value.toDouble(), 0.001 + abs(wanted) * 0.0002)
            }
        }
    }

    @Test fun jitterIsInterpolatedAndAGapDiscardsThePartialWindow() {
        val times = mutableListOf<Long>()
        var gaps = 0
        val grid = MotionWindows({ gaps++ }) { midpoint, rows ->
            assertEquals(100, rows.size)
            assertEquals(1.98, rows.last().ax - rows.first().ax, 0.0001)
            times += midpoint
        }
        fun send(t: Long) = grid.add(t, MotionAxes(t / 1000.0, 0.0, 9.8, 0.0, 0.0, 0.0))
        for (t in 0L..2450L step 17) send(t)
        for (t in 3000L..5000L step 16) send(t)
        assertEquals(listOf(990L, 3990L), times)
        assertEquals(1, gaps)
    }

    @Test fun quietUncertainOrSmoothWindowsNeverCreateAHazard() {
        assertNull(surfaceSuggestion(floatArrayOf(0.99f, 0.005f, 0.005f), 0.5f, 100))
        assertNull(surfaceSuggestion(floatArrayOf(0.01f, 0.96f, 0.03f), 0.01f, 100))
        assertNull(surfaceSuggestion(floatArrayOf(0.04f, 0.53f, 0.43f), 1f, 100))
        assertNull(surfaceSuggestion(floatArrayOf(Float.NaN, 0.1f, 0.9f), 1f, 100))
        assertEquals(RouteReportKind.BUMP, surfaceSuggestion(floatArrayOf(0.03f, 0.05f, 0.92f), 1f, 100)?.kind)
    }
}
