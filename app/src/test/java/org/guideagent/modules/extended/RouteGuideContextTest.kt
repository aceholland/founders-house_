package org.guideagent.modules.extended

import org.junit.After
import org.junit.Assert.*
import org.junit.Test

class RouteGuideContextTest {
    @After fun clearContext() { RouteGuideContext.clear() }

    @Test fun manualAdvisoryExpiresAndCanBeClearedWithoutGps() {
        RouteGuideContext.publish(snapshot(RouteContextSource.MANUAL_SELECTION, elapsed = 100))
        RouteGuideContext.clearGps()
        assertNotNull(RouteGuideContext.snapshot(100 + RouteGuideContext.MANUAL_FRESHNESS_MILLIS, 2000))
        assertNull(RouteGuideContext.snapshot(101 + RouteGuideContext.MANUAL_FRESHNESS_MILLIS, 2000))
        RouteGuideContext.publish(snapshot(RouteContextSource.MANUAL_SELECTION, elapsed = 100))
        RouteGuideContext.clear()
        assertNull(RouteGuideContext.snapshot(100, 2000))
    }

    @Test fun gpsContextExpiresQuicklyAndStopsExplicitly() {
        RouteGuideContext.publish(snapshot(RouteContextSource.GPS_FIX, elapsed = 100))
        assertNotNull(RouteGuideContext.snapshot(100 + RouteGuideContext.GPS_FRESHNESS_MILLIS, 2000))
        assertNull(RouteGuideContext.snapshot(101 + RouteGuideContext.GPS_FRESHNESS_MILLIS, 2000))
        RouteGuideContext.publish(snapshot(RouteContextSource.GPS_FIX, elapsed = 100))
        RouteGuideContext.clearGps()
        assertNull(RouteGuideContext.snapshot(100, 2000))
    }

    @Test fun anApproachingReportExpiresEvenBetweenGpsFixes() {
        val gps = snapshot(RouteContextSource.GPS_FIX, elapsed = 100).copy(
            upcomingHazard = true, upcomingExpiresAtMillis = 2030,
            maneuverKey = "next-edge", maneuverText = "Reported bump on next segment")
        RouteGuideContext.publish(gps)
        assertTrue(RouteGuideContext.snapshot(105, 2029)!!.upcomingHazard)
        val expired = RouteGuideContext.snapshot(106, 2030)!!
        assertFalse(expired.upcomingHazard)
        assertNull(expired.maneuverText)
        assertNull(expired.maneuverKey)
        assertEquals(gps.segmentId, expired.segmentId)
    }

    @Test fun onlyAFreshAccurateGpsSegmentCanAttachAReviewableTerrainObservation() {
        val terrain = org.guideagent.modules.guide.TerrainHazard(org.guideagent.modules.guide.TerrainKind.DROP,
            org.guideagent.modules.guide.Direction.AHEAD, 1.4f)
        val gps = snapshot(RouteContextSource.GPS_FIX, elapsed = 1000)
        GuideHazardDrafts.clear()
        try {
            for (route in listOf(gps.copy(source = RouteContextSource.MANUAL_SELECTION),
                gps.copy(gpsAccuracyMeters = 12.0), gps.copy(publishedElapsedMillis = 0))) {
                GuideHazardDrafts.remember(terrain, route, 3500, 8000)
                assertNull(GuideHazardDrafts.recent("graph", 3500))
            }
            GuideHazardDrafts.remember(terrain, gps, 3500, 8000)
            val draft = GuideHazardDrafts.recent("graph", 3500)!!
            assertEquals("segment", draft.edgeId)
            assertEquals(RouteReportKind.LEVEL_CHANGE, draft.kind)
            assertNull(GuideHazardDrafts.recent("other graph", 3500))
            assertNull(GuideHazardDrafts.recent("graph", 123501))
        } finally { GuideHazardDrafts.clear() }
    }

    @Test fun reportExpiryAndUpdatesAreIndependentOfTheAdvisoryLifetime() {
        RouteGuideContext.publish(snapshot(RouteContextSource.MANUAL_SELECTION, elapsed = 101))
        val report = RouteReport("segment", RouteReportKind.BLOCKED, "Construction", 1000, 2500)
        RouteGuideContext.updateReport("graph", "segment", report, 2000)
        assertEquals("Obstacle or closed / missing path. Construction",
            RouteGuideContext.snapshot(200, 2499)!!.reportedHazard!!.message)
        assertNull(RouteGuideContext.snapshot(200, 2500)!!.reportedHazard)
        RouteGuideContext.updateReport("other", "segment", report, 2000)
        assertNull(RouteGuideContext.snapshot(200, 2500)!!.reportedHazard)
        assertEquals(0.9, RouteGuideContext.snapshot(200, 2500)!!.minimumWidthMeters!!, 0.0001)
    }

    @Test fun gpsOwnerCannotClearAnotherOwnerOrAnExplicitManualPin() {
        val manual = snapshot(RouteContextSource.MANUAL_SELECTION, elapsed = 100)
        val gpsOwner = RouteGuideContext.newGpsOwner()
        val gps = snapshot(RouteContextSource.GPS_FIX, elapsed = 200).copy(ownerToken = gpsOwner)
        RouteGuideContext.publish(manual)
        RouteGuideContext.publish(gps)
        RouteGuideContext.clearGps(RouteGuideContext.newGpsOwner())
        assertEquals(gps, RouteGuideContext.snapshot(200, 2000))
        RouteGuideContext.clearGps(gpsOwner)
        assertEquals(manual, RouteGuideContext.snapshot(201, 2000))
    }

    @Test fun expiredGpsFallsBackOnlyToAStillFreshManualPin() {
        val manual = snapshot(RouteContextSource.MANUAL_SELECTION, elapsed = 100)
        RouteGuideContext.publish(manual)
        RouteGuideContext.publish(snapshot(RouteContextSource.GPS_FIX, elapsed = 200))
        assertEquals(RouteContextSource.GPS_FIX, RouteGuideContext.snapshot(201, 2000)!!.source)
        assertEquals(manual, RouteGuideContext.snapshot(200 + RouteGuideContext.GPS_FRESHNESS_MILLIS + 1, 2000))
        assertNull(RouteGuideContext.snapshot(100 + RouteGuideContext.MANUAL_FRESHNESS_MILLIS + 1, 2000))
    }

    @Test fun startingADifferentRouteRemovesAConflictingManualPin() {
        val manual = snapshot(RouteContextSource.MANUAL_SELECTION, elapsed = 100)
        RouteGuideContext.publish(manual)
        RouteGuideContext.retainManualForRoute("graph", setOf("segment", "next"))
        assertEquals(manual, RouteGuideContext.snapshot(200, 2000))
        RouteGuideContext.retainManualForRoute("graph", setOf("different-segment"))
        assertNull(RouteGuideContext.snapshot(200, 2000))
        RouteGuideContext.publish(manual)
        RouteGuideContext.retainManualForRoute("other-graph", setOf("segment"))
        assertNull(RouteGuideContext.snapshot(200, 2000))
    }

    private fun snapshot(source: RouteContextSource, elapsed: Long) = RouteGuideSnapshot(
        "graph", "segment", "Sidewalk", RouteProfile.MANUAL_WHEELCHAIR, 0.9, 1.2, null,
        if (source == RouteContextSource.GPS_FIX) 20.0 else null,
        if (source == RouteContextSource.GPS_FIX) 80.0 else null, source,
        if (source == RouteContextSource.GPS_FIX) 5.0 else null, elapsed
    )
}
