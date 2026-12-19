package org.guideagent.modules.extended

import org.guideagent.modules.guide.Direction
import org.guideagent.modules.guide.SceneObservation
import org.guideagent.modules.guide.SceneSnapshot
import org.guideagent.modules.guide.SceneSource
import org.junit.Assert.*
import org.junit.Test

class SceneFactsTest {
    @Test fun recoversOnlyTheOriginalConfirmedSummaryFormat() {
        val original = SceneSnapshot(1000, SceneSource.GUIDE, listOf(
            SceneObservation("chair", Direction.LEFT, 1.2f),
            SceneObservation("cup", Direction.RIGHT)))
        val recovered = parseLegacyScene(original.memorySummary(), 1000)!!
        assertEquals(original, recovered)
        assertNull(parseLegacyScene("I think there used to be a chair.", 1000))
        assertNull(parseLegacyScene("Guide frame.\n2 objects detected.\nChair, left.", 1000))
    }

    @Test fun revisitTracksCountsDirectionsAndUnambiguousDepth() {
        val previous = SceneSnapshot(1000, SceneSource.GUIDE, listOf(
            SceneObservation("chair", Direction.LEFT, 2f),
            SceneObservation("cup", Direction.RIGHT, 1f)))
        val current = SceneSnapshot(2000, SceneSource.GUIDE, listOf(
            SceneObservation("chair", Direction.RIGHT, 1.2f),
            SceneObservation("person", Direction.AHEAD, 3f)))
        val comparison = compareSceneSnapshots(previous, current)
        assertTrue(comparison.changes.contains(SceneChange.Count("cup", 1, 0)))
        assertTrue(comparison.changes.contains(SceneChange.Count("person", 0, 1)))
        assertTrue(comparison.changes.any { it is SceneChange.Directions && it.label == "chair" })
        assertTrue(comparison.changes.any { it is SceneChange.EstimatedDistance && it.label == "chair" })
        assertTrue(comparison.comparedDistance)
        assertTrue(comparison.description().contains("Cup was previously recognized"))
    }

    @Test fun repeatedLabelsAndCameraOnlyFramesDoNotInventMetricChanges() {
        val old = SceneSnapshot(1, SceneSource.GUIDE, listOf(
            SceneObservation("chair", Direction.LEFT, 1f),
            SceneObservation("chair", Direction.RIGHT, 3f)))
        val new = SceneSnapshot(2, SceneSource.CAMERA, listOf(
            SceneObservation("chair", Direction.LEFT, 7f),
            SceneObservation("chair", Direction.RIGHT, 8f)))
        val comparison = compareSceneSnapshots(old, new)
        assertFalse(comparison.changes.any { it is SceneChange.EstimatedDistance })
        assertFalse(comparison.comparedDistance)
        assertTrue(comparison.description().contains("No difference was detected"))
        assertTrue(comparison.description().contains("metric depth in both views"))
    }
}
