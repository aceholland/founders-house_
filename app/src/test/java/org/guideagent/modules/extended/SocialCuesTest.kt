package org.guideagent.modules.extended

import org.guideagent.modules.guide.Direction
import org.junit.Assert.*
import org.junit.Test

class SocialCuesTest {
    private val neutral = mapOf(
        "mouthSmileLeft" to 0.1f, "mouthSmileRight" to 0.1f,
        "browInnerUp" to 0.1f, "browOuterUpLeft" to 0.1f,
        "browOuterUpRight" to 0.1f, "jawOpen" to 0.1f
    )

    @Test fun reportsOnlyObservableShapeCues() {
        val reading = readSocialCues(1, neutral + mapOf(
            "mouthSmileLeft" to 0.8f, "browOuterUpRight" to 0.85f, "jawOpen" to 0.7f))
        assertTrue(reading.faceDetected)
        assertEquals("Face detected. Smile-like mouth shape, raised eyebrow shape, open mouth shape.",
            reading.description())
    }

    @Test fun weakOrMissingScoresDoesNotInventExpression() {
        assertEquals("Face detected. No clear smile-like mouth shape, raised eyebrow or open mouth cue.",
            readSocialCues(1, neutral).description())
        assertEquals("Face detected. Facial shape cues unavailable for this frame.",
            readSocialCues(1, neutral - "jawOpen").description())
        assertEquals("Face detected. Facial shape cues unavailable for this frame.",
            readSocialCues(1, neutral + ("jawOpen" to Float.NaN)).description())
    }

    @Test fun zeroAndMultipleFacesReportPresenceWithoutAttributingShapes() {
        val none = readSocialCues(0, emptyMap())
        assertFalse(none.faceDetected)
        assertEquals("No face detected in this frame.", none.description())
        val multiple = readSocialCues(2, neutral + ("jawOpen" to 0.8f))
        assertTrue(multiple.faceDetected)
        assertEquals("2 faces detected. Aim at one face for individual shape cues.", multiple.description())
    }

    @Test fun addsCameraRelativeFacePositionsForSocialContext() {
        val result = readSocialCues(2, emptyMap(), listOf(Direction.LEFT, Direction.RIGHT))
        assertTrue(result.description().contains("1 left, 1 right"))
    }
}
