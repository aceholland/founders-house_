package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test

class RouteProgressMatcherTest {
    private val manual = RouteProfile.MANUAL_WHEELCHAIR.preferences()

    @Test fun projectsOntoDirectedGeometryAndReportsMappedTurn() {
        val graph = graph(listOf(point(0.0, 0.0), point(100.0, 0.0), point(100.0, 100.0)))
        val plan = AccessibleRoutes.find(graph, "n0", "n2", manual)!!
        val matcher = RouteProgressMatcher.create(graph, plan)!!
        val first = matcher.update(fix(45.0, 1.0, 5.0, 1_000), 1_000).match!!
        assertEquals(45.0, first.progressMeters, 0.2)
        assertEquals(0, first.stepIndex)
        assertEquals(RouteMappedTurn.LEFT, first.nextTurn)
        assertEquals("east", bearingName(first.bearingDegrees))
        assertTrue(first.segmentConfident)
        val nearJunction = matcher.update(fix(96.0, 0.0, 5.0, 21_000), 21_000).match!!
        assertFalse(nearJunction.segmentConfident)
        val second = matcher.update(fix(100.0, 35.0, 4.0, 41_000), 41_000).match!!
        assertEquals(1, second.stepIndex)
        assertEquals(135.0, second.progressMeters, 0.3)
        assertEquals(65.0, second.remainingMeters, 0.3)
        assertEquals("north", bearingName(second.bearingDegrees))
    }

    @Test fun reversedRouteUsesReversedPolylineAndBearing() {
        val graph = graph(listOf(point(0.0, 0.0), point(100.0, 0.0)))
        val plan = AccessibleRoutes.find(graph, "n1", "n0", manual)!!
        val match = RouteProgressMatcher.create(graph, plan)!!
            .update(fix(75.0, 0.0, 4.0, 1000), 1000).match!!
        assertEquals(25.0, match.progressMeters, 0.2)
        assertEquals("west", bearingName(match.bearingDegrees))
    }

    @Test fun inaccurateStaleAndOffRouteFixesProduceNoMatch() {
        val matcher = straightMatcher()
        assertEquals(RouteProgressState.INACCURATE, matcher.update(fix(35.0, 0.0, 30.0, 1000), 1000).state)
        assertEquals(RouteProgressState.STALE, matcher.update(fix(35.0, 0.0, 4.0, 1000), 12000).state)
        val offRoute = matcher.update(fix(35.0, 45.0, 4.0, 2000), 2000)
        assertEquals(RouteProgressState.OFF_ROUTE, offRoute.state)
        assertNull(offRoute.match)
    }

    @Test fun ambiguousParallelRouteArmsPauseInsteadOfJumpingAhead() {
        val graph = graph(listOf(point(0.0, 0.0), point(100.0, 0.0), point(100.0, 10.0), point(0.0, 10.0)))
        val plan = AccessibleRoutes.find(graph, "n0", "n3", manual)!!
        val update = RouteProgressMatcher.create(graph, plan)!!
            .update(fix(50.0, 5.0, 6.0, 1000), 1000)
        assertEquals(RouteProgressState.UNCERTAIN, update.state)
        assertNull(update.match)
    }

    @Test fun physicallyImplausibleProgressJumpDoesNotAdvanceRoute() {
        val matcher = straightMatcher()
        assertNotNull(matcher.update(fix(10.0, 0.0, 3.0, 1000), 1000).match)
        val jump = matcher.update(fix(90.0, 0.0, 3.0, 2000), 2000)
        assertEquals(RouteProgressState.UNCERTAIN, jump.state)
        assertNull(jump.match)
    }

    @Test fun destinationProximityRequiresSuccessiveFreshFixes() {
        val matcher = straightMatcher()
        assertEquals(RouteProgressState.TRACKING, matcher.update(fix(97.0, 0.0, 4.0, 1000), 1000).state)
        assertEquals(RouteProgressState.NEAR_DESTINATION, matcher.update(fix(98.0, 0.0, 4.0, 2000), 2000).state)
    }

    @Test fun syntheticAndMismatchedGeometryCannotProvideGpsProgress() {
        val example = syntheticRouteGraph()
        assertNull(RouteProgressMatcher.create(example, AccessibleRoutes.find(example, "library", "museum", manual)!!))
        val a = RouteNode("a", coordinate = point(0.0, 0.0))
        val b = RouteNode("b", coordinate = point(100.0, 0.0))
        val edge = RouteEdge("edge", "a", "b", 100.0, 0.0,
            geometry = listOf(point(0.0, 40.0), point(100.0, 40.0)))
        val mismatched = RouteGraph("local", "test", false, listOf(a, b), listOf(edge))
        assertNull(RouteProgressMatcher.create(mismatched, AccessibleRoutes.find(mismatched, "a", "b", manual)!!))
    }

    private fun straightMatcher(): RouteProgressMatcher {
        val graph = graph(listOf(point(0.0, 0.0), point(100.0, 0.0)))
        return RouteProgressMatcher.create(graph, AccessibleRoutes.find(graph, "n0", "n1", manual)!!)!!
    }

    private fun fix(east: Double, north: Double, accuracy: Double, time: Long) =
        RouteGpsFix(point(east, north), accuracy, time)

    private fun point(east: Double, north: Double) = RouteCoordinate(north / 111_194.9, east / 111_194.9)

    private fun graph(points: List<RouteCoordinate>): RouteGraph {
        val nodes = points.mapIndexed { index, coordinate -> RouteNode("n$index", coordinate = coordinate) }
        val edges = points.zipWithNext().mapIndexed { index, (first, last) ->
            RouteEdge("e$index", "n$index", "n${index + 1}", first.distanceTo(last), 0.0,
                geometry = listOf(first, last), widthMeters = 1.2)
        }
        return RouteGraph("local", "test", false, nodes, edges)
    }
}
