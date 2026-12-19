package org.guideagent.modules.extended

import org.guideagent.modules.guide.Direction
import org.guideagent.modules.guide.SceneObservation
import org.guideagent.modules.guide.SceneSnapshot
import org.guideagent.modules.guide.SceneSource
import org.junit.Assert.*
import org.junit.Test

class SceneDialogueTest {
    private val current = SceneSnapshot(2000, SceneSource.GUIDE, listOf(
        SceneObservation("chair", Direction.LEFT, 1.2f),
        SceneObservation("cup", Direction.RIGHT),
        SceneObservation("person", Direction.AHEAD, 2f)))
    private val previous = SceneSnapshot(1000, SceneSource.GUIDE, listOf(
        SceneObservation("chair", Direction.RIGHT, 2.1f),
        SceneObservation("person", Direction.AHEAD, 2.2f)))

    @Test fun followupRetainsObjectContextAndAnswersCountsWithoutChangingScope() {
        val dialogue = SceneDialogue()
        assertTrue(dialogue.answer("Where is the chair?", current, previous).contains("Chair, left"))
        assertTrue(dialogue.answer("And how far is it?", current, previous).contains("about 1.2 metres"))
        assertTrue(dialogue.answer("How many objects are there?", current, previous).startsWith("3 object detections"))
        assertTrue(dialogue.answer("How many people?", current, previous).startsWith("1 person detections"))
        assertTrue(dialogue.answer("What is on the right?", current, previous).contains("Cup, right, distance unavailable"))
    }

    @Test fun previousAndCurrentFactsRemainCameraRelative() {
        val dialogue = SceneDialogue()
        assertTrue(dialogue.answer("Where was the chair before?", current, previous).contains("Chair, right"))
        val range = dialogue.answer("Was it closer before?", current, previous)
        assertTrue(range.contains("about 2.1 metres earlier"))
        assertTrue(range.contains("about 1.2 metres in the current frame"))
        assertTrue(dialogue.answer("What changed?", current, previous).contains("Cup newly recognized"))
    }

    @Test fun nearestOnlyRanksMeasuredDepthAndUnknownObjectsAreNotInvented() {
        val dialogue = SceneDialogue()
        val nearest = dialogue.answer("What is closest?", current, previous)
        assertTrue(nearest.contains("Among the detections with depth"))
        assertTrue(nearest.contains("chair"))
        val camera = current.copy(source = SceneSource.CAMERA)
        assertTrue(dialogue.answer("What is closest?", camera, null).contains("No object distance is available"))
        assertTrue(dialogue.answer("Where are my keys?", current, null).contains("No matching object was recognized"))
    }
}
