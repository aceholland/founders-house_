package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test

class SceneSemanticSearchTest {
    @Test fun relatedResultsAreConservativeAndRankedBySimilarityThenRecency() {
        val first = SavedSighting(1, 1000, "Kitchen", "Cup, left.", "")
        val second = SavedSighting(2, 2000, "Desk", "Mug, ahead.", "")
        val weak = SavedSighting(3, 3000, "Hall", "Chair, right.", "")
        assertEquals(listOf(second, first), rankRelatedSightings(listOf(
            SceneSemanticScore(first, 0.75), SceneSemanticScore(second, 0.75),
            SceneSemanticScore(weak, 0.59), SceneSemanticScore(first, Double.NaN))))
    }
}
