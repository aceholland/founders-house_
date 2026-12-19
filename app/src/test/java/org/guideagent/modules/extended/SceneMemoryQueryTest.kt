package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test

class SceneMemoryQueryTest {
    @Test fun recallRequestsExtractTheObjectOrPlace() {
        assertEquals("keys", sceneMemoryQuery("Where did I leave my keys?"))
        assertEquals("water bottle", sceneMemoryQuery("Hey Guide Agent, where did I last see the water bottle please?"))
        assertEquals("living room", sceneMemoryQuery("Where did I last see living room"))
    }

    @Test fun describingAndRememberingAreNotSearchRequests() {
        assertNull(sceneMemoryQuery("Remember this scene"))
        assertNull(sceneMemoryQuery("Describe surroundings"))
        assertNull(sceneMemoryQuery("Where did I leave my"))
        assertTrue(requestsSceneDescription("Please describe the scene"))
        assertFalse(requestsSceneDescription("Scene memory"))
    }

    @Test fun optionalMemoryNoteRemainsDistinctFromDetectedObjects() {
        val summary = "Rear camera snapshot.\nCup, right.\nDistances unavailable for this frame."
        assertEquals(summary, sightingDescription(summary, ""))
        assertEquals("$summary\nYour note. Keys beside the cup", sightingDescription(summary, "Keys beside the cup"))
    }
}
