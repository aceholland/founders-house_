package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test

class GuideRouteNavigatorTest {
    private val preferences = RouteProfile.MANUAL_WHEELCHAIR.preferences().copy(minimumWidthMeters = 0.9)

    @Test fun explicitHandoffIsSingleUseAndMonotonicallyExpiring() {
        val slot = GuideRouteHandoffSlot()
        val first = selection()
        slot.offer(first, 1000L)
        assertSame(first, slot.consume(1000L + GuideRouteHandoffSlot.FRESHNESS_MILLIS))
        assertNull(slot.consume(1000L + GuideRouteHandoffSlot.FRESHNESS_MILLIS))

        slot.offer(first, 1000L)
        assertNull(slot.consume(1000L + GuideRouteHandoffSlot.FRESHNESS_MILLIS + 1))
        assertNull(slot.consume(1000L))
        slot.offer(first, 1000L)
        assertNull(slot.consume(999L))

        slot.offer(first, 1000L)
        assertTrue(slot.expire(1000L + GuideRouteHandoffSlot.FRESHNESS_MILLIS + 1))
        assertNull(slot.consume(1000L))
    }

    @Test fun newerExplicitOfferReplacesEarlierOfferAndCanBeCancelled() {
        val slot = GuideRouteHandoffSlot()
        val first = selection()
        val second = selection()
        slot.offer(first, 1000L)
        slot.offer(second, 2000L)
        assertSame(second, slot.consume(3000L))
        slot.offer(first, 4000L)
        slot.cancel()
        assertNull(slot.consume(5000L))
    }

    @Test fun syntheticOrEmptyRouteCannotBeHandedToGuide() {
        val example = syntheticRouteGraph()
        val examplePlan = AccessibleRoutes.find(example, "library", "museum", preferences.copy(minimumWidthMeters = null))!!
        assertNull(GuideRouteSelection.create(example, examplePlan, preferences, emptyList()))
        val imported = graph()
        val empty = AccessibleRoutes.find(imported, "a", "a", preferences)!!
        assertNull(GuideRouteSelection.create(imported, empty, preferences, emptyList()))
    }

    @Test fun snapshotsIncludeStableManeuverAndChangingProgressWithExpiringReport() {
        val report = RouteReport("e0", RouteReportKind.ROUGH_SURFACE, "Uneven pavement", 1000L, 5000L)
        val selection = selection(listOf(report))
        val first = selection.update(fix(40.0, 0.0, 1000L), 1000L, 2000L, 12L)
        val start = requireNotNull(first.snapshot)
        assertEquals("east", start.heading)
        assertEquals("North path", start.nextSegmentName)
        assertEquals(RouteMappedTurn.LEFT, start.nextTurn)
        assertEquals(12L, start.ownerToken)
        assertEquals(0.9, start.minimumWidthMeters!!, 0.001)
        assertEquals("Rough surface. Uneven pavement", start.reportedHazard?.message)
        assertEquals(160.0, start.remainingMeters!!, 0.2)

        val second = selection.update(fix(55.0, 0.0, 5000L), 5000L, 5500L, 12L)
        assertEquals(first.statusKey, second.statusKey)
        assertEquals(first.statusText, second.statusText)
        assertEquals(first.snapshot?.maneuverText, second.snapshot?.maneuverText)
        assertEquals(145.0, second.snapshot!!.remainingMeters!!, 0.2)
        assertNull(second.snapshot.reportedHazard)

        val approaching = selection.update(fix(72.0, 0.0, 11_000L), 11_000L, 6000L, 12L)
        assertNotEquals(first.statusKey, approaching.statusKey)
        assertTrue(approaching.statusText.contains("Mapped path bends left"))
        val movedBack = selection.update(fix(66.0, 0.0, 16_000L), 16_000L, 7000L, 12L)
        assertEquals(approaching.statusKey, movedBack.statusKey)
        assertEquals(approaching.statusText, movedBack.statusText)
    }

    @Test fun inaccurateOffRouteAndAmbiguousJunctionFixesPublishNoSegmentAdvisory() {
        val route = selection()
        val inaccurate = route.update(fix(25.0, 0.0, 1000L, 40.0), 1000L, 2000L, 1L)
        assertNull(inaccurate.snapshot)
        assertEquals(RouteProgressState.INACCURATE.name, inaccurate.statusKey)
        val junction = route.update(fix(98.0, 0.0, 5000L), 5000L, 2000L, 1L)
        assertNull(junction.snapshot)
        assertTrue(junction.statusKey.startsWith("junction-"))
        val offRoute = route.update(fix(30.0, 50.0, 10000L), 10000L, 2000L, 1L)
        assertNull(offRoute.snapshot)
        assertEquals(RouteProgressState.OFF_ROUTE.name, offRoute.statusKey)
    }

    @Test fun nearDestinationAdvisoryDoesNotClaimArrival() {
        val route = selection()
        val first = route.update(fix(100.0, 97.0, 1000L), 1000L, 2000L, 1L)
        val second = route.update(fix(100.0, 98.0, 2000L), 2000L, 2000L, 1L)
        assertNotNull(first.snapshot)
        assertNotNull(second.snapshot)
        assertNotEquals(first.statusKey, second.statusKey)
        assertTrue(second.statusText.contains("near the mapped destination"))
        assertTrue(second.statusText.contains("Confirm"))
    }

    private fun selection(reports: List<RouteReport> = emptyList()): GuideRouteSelection {
        val graph = graph()
        val plan = AccessibleRoutes.find(graph, "a", "c", preferences, reports, now = 2000L)!!
        return GuideRouteSelection.create(graph, plan, preferences, reports)!!
    }

    private fun graph(): RouteGraph {
        val first = point(0.0, 0.0)
        val middle = point(100.0, 0.0)
        val last = point(100.0, 100.0)
        return RouteGraph("imported", "Mapped test path", false, listOf(
            RouteNode("a", coordinate = first), RouteNode("b", coordinate = middle), RouteNode("c", coordinate = last)), listOf(
            RouteEdge("e0", "a", "b", 100.0, 0.0, name = "East path", geometry = listOf(first, middle), widthMeters = 1.2),
            RouteEdge("e1", "b", "c", 100.0, 0.0, name = "North path", geometry = listOf(middle, last), widthMeters = 1.2)))
    }

    private fun point(east: Double, north: Double) = RouteCoordinate(north / 111_194.9, east / 111_194.9)

    private fun fix(east: Double, north: Double, elapsed: Long, accuracy: Double = 4.0) =
        RouteGpsFix(point(east, north), accuracy, elapsed)
}
