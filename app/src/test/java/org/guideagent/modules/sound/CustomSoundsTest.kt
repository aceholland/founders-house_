package org.guideagent.modules.sound

import org.guideagent.core.FeedbackEngine
import org.guideagent.core.Haptic
import org.guideagent.core.Priority
import org.junit.Assert.*
import org.junit.Test
import kotlin.math.PI
import kotlin.math.sin

class CustomSoundsTest {
    private val chimeScores = mapOf("Chime" to 0.87f, "Bell" to 0.40f, "Alarm clock" to 0.16f)

    private fun samples(frequency: Double, amplitude: Float = 0.13f) = FloatArray(15_600) {
        amplitude * sin(2 * PI * frequency * it / 16_000).toFloat()
    }

    private fun feature(frequency: Double) = requireNotNull(
        SoundFeature.fromWindow(chimeScores, samples(frequency))).feature

    private fun learned(id: String, frequency: Double, priority: Priority = Priority.INFO) =
        LearnedSound(id, id, priority, listOf(feature(frequency), feature(frequency + 3), feature(frequency - 3)))

    @Test fun silenceAndDominantBackgroundAreRejected() {
        assertNull(SoundFeature.fromWindow(chimeScores, FloatArray(15_600)))
        assertNull(SoundFeature.fromWindow(mapOf("Chime" to 0.05f), samples(440.0)))
        assertNull(SoundFeature.fromWindow(mapOf("Silence" to 0.97f, "Chime" to 0.22f), samples(440.0)))
    }

    @Test fun spectralSummaryDistinguishesTonesWithEqualModelScores() {
        val first = feature(440.0)
        assertTrue(compatibleSoundExample(listOf(first), feature(445.0)))
        assertFalse(compatibleSoundExample(listOf(first), feature(1_500.0)))
        val restored = requireNotNull(SoundFeature.restore(first.scores, first.spectrum))
        assertEquals(1f, first.similarity(restored), 0.0001f)
        val matcher = CustomSoundMatcher(listOf(learned("First", 440.0), learned("Second", 1_500.0)))
        assertEquals("First", matcher.match(feature(445.0))!!.sound.id)
        assertEquals("Second", matcher.match(feature(1_507.0))!!.sound.id)
    }

    @Test fun oneMatchingExampleAndAmbiguousProfilesCannotTrigger() {
        val inconsistent = LearnedSound("mixed", "Mixed", Priority.INFO,
            listOf(feature(440.0), feature(1_500.0), feature(2_400.0)))
        assertNull(CustomSoundMatcher(listOf(inconsistent)).match(feature(440.0)))
        val indistinguishable = listOf(learned("first", 440.0), learned("second", 441.0))
        assertNull(CustomSoundMatcher(indistinguishable).match(feature(442.0)))
    }

    @Test fun alertsRequireConfirmationAndDeduplicateAcrossShortGaps() {
        val alerts = CustomSoundAlerts(CustomSoundMatcher(listOf(learned("Chime", 440.0))))
        val match = feature(440.0)
        assertTrue(alerts.classify(match, 0).isEmpty())
        assertEquals("custom-sound:Chime", alerts.classify(match, 500).single().key)
        assertEquals(Haptic.ACTION, alerts.classify(match, 1_000).single().haptic)
        assertTrue(alerts.classify(null, 3_000).isEmpty())
        assertTrue(alerts.classify(match, 3_500).isEmpty())
        assertTrue(alerts.classify(match, 4_000).isEmpty())
        alerts.classify(null, 5_000)
        assertTrue(alerts.classify(match, 9_000).isEmpty())
        assertEquals("custom-sound:Chime", alerts.classify(match, 9_500).single().key)
    }

    @Test fun aLearnedWarningCannotReplaceAnExistingSirenDanger() {
        val alerts = CustomSoundAlerts(CustomSoundMatcher(listOf(learned("Chime", 440.0, Priority.WARNING))))
        alerts.classify(feature(440.0), 0)
        val custom = alerts.classify(feature(440.0), 500)
        assertEquals(Priority.WARNING, custom.single().priority)
        val builtIn = SoundAlerts().classify(mapOf("Siren" to 0.96f), 0.5f, 500)
        val feedback = FeedbackEngine(emptyList())
        feedback.replace("sound", builtIn + custom)
        assertEquals(Priority.DANGER, feedback.current?.priority)
        assertEquals(Haptic.SIREN, feedback.current?.haptic)
    }
}
