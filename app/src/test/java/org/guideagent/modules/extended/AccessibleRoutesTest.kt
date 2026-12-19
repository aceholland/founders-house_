package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayInputStream

class AccessibleRoutesTest {
    private val manual = RouteProfile.MANUAL_WHEELCHAIR.preferences()

    @Test fun exampleChoosesDifferentRoutesForMobilityProfiles() {
        val graph = syntheticRouteGraph()
        assertTrue(graph.example)
        val wheelchair = AccessibleRoutes.find(graph, "library", "museum", manual)!!
        assertEquals(listOf("garden-path", "ramp-approach", "ramp-crossing"), wheelchair.steps.map { it.edge.id })
        assertEquals(160.0, wheelchair.distanceMeters, 0.0001)
        val cane = AccessibleRoutes.find(graph, "library", "museum", RouteProfile.SUPPORT_CANE.preferences())!!
        assertEquals(listOf("stairs", "plaza"), cane.steps.map { it.edge.id })
        assertTrue(cane.warnings.contains("Steps"))
        val walker = AccessibleRoutes.find(graph, "library", "museum", RouteProfile.WALKER.preferences())!!
        assertEquals(wheelchair.steps.map { it.edge.id }, walker.steps.map { it.edge.id })
    }

    @Test fun confirmedReportChangesRouteUntilExactExpiry() {
        val graph = syntheticRouteGraph()
        val report = RouteReport("ramp-crossing", RouteReportKind.BLOCKED, "Construction", 100, 1000)
        assertNull(AccessibleRoutes.find(graph, "library", "museum", manual, listOf(report), now = 999))
        assertNotNull(AccessibleRoutes.find(graph, "library", "museum", manual, listOf(report), now = 1000))
    }

    @Test fun stepAndCurbReportsApplyTheChosenMobilityPolicy() {
        val graph = graph(RouteEdge("edge", "a", "b", 10.0, 0.01))
        for (kind in listOf(RouteReportKind.STEPS, RouteReportKind.RAISED_CURB)) {
            val report = RouteReport("edge", kind, "", 10, 20)
            assertNull(AccessibleRoutes.find(graph, "a", "b", manual, listOf(report), 15))
            val cane = AccessibleRoutes.find(graph, "a", "b", RouteProfile.SUPPORT_CANE.preferences(), listOf(report), 15)!!
            assertTrue(cane.warnings.any { it.contains("Local report") })
        }
    }

    @Test fun uphillAndDownhillLimitsRespectDirection() {
        val graph = graph(RouteEdge("slope", "a", "b", 20.0, 0.07))
        val preference = manual.copy(maxUphill = 0.05, maxDownhill = 0.08)
        assertNull(AccessibleRoutes.find(graph, "a", "b", preference))
        assertEquals(-0.07, AccessibleRoutes.find(graph, "b", "a", preference)!!.steps.single().incline!!, 0.0001)
    }

    @Test fun oneWayPathsRespectPedestrianDirection() {
        val graph = graph(RouteEdge("oneway", "a", "b", 20.0, 0.0, direction = RouteDirection.FORWARD))
        assertNotNull(AccessibleRoutes.find(graph, "a", "b", manual))
        assertNull(AccessibleRoutes.find(graph, "b", "a", manual))
    }

    @Test fun unknownCrossingConditionsAreExcludedUntilEnabled() {
        val graph = graph(RouteEdge("crossing", "a", "b", 10.0, null, RouteKind.CROSSING))
        assertNull(AccessibleRoutes.find(graph, "a", "b", manual))
        val review = AccessibleRoutes.find(graph, "a", "b", manual.copy(allowUnknown = true))!!
        assertTrue(review.warnings.contains("Slope unmeasured or disputed"))
        assertTrue(review.warnings.contains("Curb or ramp details unknown"))
    }

    @Test fun missingExitCurbIsNotTreatedAsAKnownRamp() {
        val graph = RouteGraph("local", "test", false,
            listOf(RouteNode("a", curb = RouteCurb.LOWERED), RouteNode("b")),
            listOf(RouteEdge("crossing", "a", "b", 10.0, 0.01, RouteKind.CROSSING)))
        assertNull(AccessibleRoutes.find(graph, "a", "b", manual))
    }

    @Test fun splitCrossingCanUseKnownCurbsAndBareInteriorJunction() {
        val graph = RouteGraph("local", "test", false,
            listOf(RouteNode("a", curb = RouteCurb.LOWERED), RouteNode("b"), RouteNode("c", curb = RouteCurb.FLUSH)),
            listOf(RouteEdge("half1", "a", "b", 10.0, 0.01, RouteKind.CROSSING),
                RouteEdge("half2", "b", "c", 10.0, -0.01, RouteKind.CROSSING)))
        assertEquals(listOf("half1", "half2"), AccessibleRoutes.find(graph, "a", "c", manual)!!.steps.map { it.edge.id })
    }

    @Test fun costPrefersModerateGradeDespiteLongerDistance() {
        val graph = RouteGraph("local", "test", false, listOf(RouteNode("a"), RouteNode("b"), RouteNode("c")),
            listOf(RouteEdge("direct", "a", "b", 100.0, 0.05),
                RouteEdge("flat1", "a", "c", 60.0, 0.0), RouteEdge("flat2", "c", "b", 60.0, 0.0)))
        val route = AccessibleRoutes.find(graph, "a", "b", manual)!!
        assertEquals(listOf("flat1", "flat2"), route.steps.map { it.edge.id })
        assertEquals(120.0, route.distanceMeters, 0.0001)
    }

    @Test fun canResolveNamedPlacesAndSegmentIds() {
        val graph = syntheticRouteGraph()
        assertEquals("museum", graph.findNode("Museum")!!.id)
        assertEquals("museum", graph.findNode("Museum (museum)")!!.id)
        val edge = graph.findEdge("ramp-crossing")!!
        assertEquals(edge, graph.findEdge(graph.edgeChoice(edge)))
    }

    @Test fun optionalWidthAndWheelchairRestrictionsUseMappedAndReportedAttributes() {
        val narrow = graph(RouteEdge("narrow", "a", "b", 20.0, 0.0, widthMeters = 0.75))
        assertNull(AccessibleRoutes.find(narrow, "a", "b", manual.copy(minimumWidthMeters = 0.9)))
        val denied = graph(RouteEdge("denied", "a", "b", 20.0, 0.0, wheelchairAccess = RouteWheelchairAccess.NO))
        assertNull(AccessibleRoutes.find(denied, "a", "b", manual))
        assertNotNull(AccessibleRoutes.find(denied, "a", "b", RouteProfile.SUPPORT_CANE.preferences()))
        val unknown = graph(RouteEdge("unknown", "a", "b", 20.0, 0.0))
        val width = manual.copy(minimumWidthMeters = 0.9)
        assertNull(AccessibleRoutes.find(unknown, "a", "b", width))
        assertTrue(AccessibleRoutes.find(unknown, "a", "b", width.copy(allowUnknown = true))!!.warnings
            .contains("Clear path width unknown or disputed"))
    }

    @Test fun localNarrowPathReportDisputesPreviouslyMappedWidth() {
        val graph = graph(RouteEdge("edge", "a", "b", 10.0, 0.0, widthMeters = 1.5))
        val preference = manual.copy(minimumWidthMeters = 0.9)
        val report = RouteReport("edge", RouteReportKind.NARROW_PATH, "Temporary barrier", 100, 200)
        assertNull(AccessibleRoutes.find(graph, "a", "b", preference, listOf(report), 199))
        assertNotNull(AccessibleRoutes.find(graph, "a", "b", preference, listOf(report), 200))
    }

    @Test fun graphStreamAcceptsExactlyItsSizeLimit() {
        val bounded = ByteArray(MAX_ROUTE_FILE_BYTES)
        assertEquals(bounded.size, readRouteDocument(ByteArrayInputStream(bounded)).size)
    }

    @Test(expected = IllegalArgumentException::class) fun graphStreamRejectsDocumentBeyondSizeLimit() {
        readRouteDocument(ByteArrayInputStream(ByteArray(MAX_ROUTE_FILE_BYTES + 1)))
    }

    private fun graph(edge: RouteEdge) = RouteGraph("local", "test", false, listOf(RouteNode("a"), RouteNode("b")), listOf(edge))
}
