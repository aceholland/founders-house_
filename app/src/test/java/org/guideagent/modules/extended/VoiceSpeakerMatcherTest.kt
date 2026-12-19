package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test

class VoiceSpeakerMatcherTest {
    private fun sample(first: Float, second: Float = 0f, frames: Int = 420): SpeakerSample {
        val vector = FloatArray(VoiceSpeakerMatcher.DIMENSIONS)
        vector[0] = first
        vector[1] = second
        return SpeakerSample(vector, frames)
    }

    @Test fun consistentEnrollmentProducesNormalizedTemplate() {
        val inputs = listOf(sample(2f), sample(4f, 0.3f), sample(3f, -0.2f))
        val template = VoiceSpeakerMatcher.enroll(inputs)!!
        assertEquals(1f, template.sumOf { (it * it).toDouble() }.toFloat(), 0.0001f)
        assertTrue(VoiceSpeakerMatcher.matches(template, sample(3f, 0.1f)))
        assertFalse(VoiceSpeakerMatcher.matches(template, sample(0f, 3f)))
        assertEquals(2f, inputs.first().vector[0], 0f)
    }

    @Test fun inconsistentOrInsufficientEnrollmentFails() {
        assertNull(VoiceSpeakerMatcher.enroll(listOf(sample(1f), sample(0f, 1f), sample(1f))))
        assertNull(VoiceSpeakerMatcher.enroll(listOf(sample(1f), sample(1f))))
        assertNull(VoiceSpeakerMatcher.enroll(listOf(sample(1f), sample(1f, frames = 299), sample(1f))))
    }

    @Test fun verificationRejectsInsufficientSpeechAndInvalidVectors() {
        val template = sample(1f).vector
        assertFalse(VoiceSpeakerMatcher.matches(template, sample(1f, frames = 100)))
        assertFalse(VoiceSpeakerMatcher.matches(template, sample(Float.NaN)))
        assertFalse(VoiceSpeakerMatcher.matches(template, sample(0f)))
        assertFalse(VoiceSpeakerMatcher.matches(template, SpeakerSample(FloatArray(5), 400)))
        assertFalse(VoiceSpeakerMatcher.matches(template, sample(0.5f, 0.866f)))
    }
}
