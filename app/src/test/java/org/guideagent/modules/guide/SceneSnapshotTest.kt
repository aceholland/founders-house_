package org.guideagent.modules.guide

import org.junit.After
import org.junit.Assert.*
import org.junit.Test

class SceneSnapshotTest {
    @After fun clearCache() { RecentGuideScene.clear() }

    @Test fun homeReadoutPrefersOneCentralDetectionThenExpires() {
        val scene = SceneSnapshot(0, SceneSource.GUIDE, listOf(
            SceneObservation("chair", Direction.LEFT), SceneObservation("person", Direction.AHEAD)))
        assertEquals("In view: person, ahead.", RecentGuideFrame(scene, 1500).viewStatus())
        assertFalse(RecentGuideFrame(scene, 1501).viewStatus().contains("person"))
        assertEquals("No object recognized yet.", RecentGuideFrame(scene.copy(objects = emptyList()), 0).viewStatus())
    }

    @Test fun cameraSnapshotHasDirectionsButNeverClaimsMetricDistance() {
        val snapshot = SceneSnapshot(100, SceneSource.CAMERA, listOf(
            SceneObservation("chair", directionFromCenter(0.2f), 2f),
            SceneObservation("person", directionFromCenter(0.5f)),
            SceneObservation("cup", directionFromCenter(0.8f))))
        val description = snapshot.description()
        assertTrue(description.contains("Chair, left"))
        assertTrue(description.contains("Person, ahead"))
        assertTrue(description.contains("Cup, right"))
        assertTrue(description.contains("Distances unavailable"))
        assertFalse(description.contains("metre"))
    }

    @Test fun guideDescriptionOnlyIncludesValidObjectDepths() {
        val snapshot = SceneSnapshot(100, SceneSource.GUIDE, listOf(
            SceneObservation("chair", Direction.LEFT, 1.24f),
            SceneObservation("person", Direction.AHEAD, Float.NaN),
            SceneObservation("cup", Direction.RIGHT, null)))
        val description = snapshot.description()
        assertTrue(description.contains("Chair, left, about 1.2 metres"))
        assertTrue(description.contains("Person, ahead, distance unavailable"))
        assertTrue(description.contains("Cup, right, distance unavailable"))
        assertTrue(snapshot.memorySummary().startsWith("Guide frame."))
    }

    @Test fun emptySnapshotDoesNotReportClearPath() {
        val description = SceneSnapshot(100, SceneSource.CAMERA, emptyList()).description()
        assertTrue(description.contains("No objects recognized"))
        assertTrue(description.contains("Distances unavailable"))
    }

    @Test fun guideCacheUsesElapsedAgeAndKeepsOriginalObservations() {
        val observations = mutableListOf(SceneObservation("chair", Direction.AHEAD, 2f))
        RecentGuideScene.publish(50_000, 1_000, observations)
        observations.clear()
        assertNull(RecentGuideScene.recent(999))
        val result = RecentGuideScene.recent(1_000 + RecentGuideScene.FRESHNESS_MILLIS)!!
        assertEquals(50_000L, result.snapshot.capturedAtMillis)
        assertEquals(RecentGuideScene.FRESHNESS_MILLIS, result.ageMillis)
        assertEquals(1, result.snapshot.objects.size)
        assertNull(RecentGuideScene.recent(1_001 + RecentGuideScene.FRESHNESS_MILLIS))
    }
}
