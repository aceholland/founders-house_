package org.guideagent.core

import org.junit.Assert.*
import org.junit.Test

class AssistancePersonalizationTest {
    @Test fun visionAndMobilitySuggestVoiceAndAccessibleFeedback() {
        for (need in listOf(AssistanceNeed.VISION, AssistanceNeed.MOBILITY)) {
            val profile = AssistancePersonalization.apply(Profile(speech = false, vibration = false),
                setOf(need), true)
            assertTrue(profile.speech)
            assertTrue(profile.vibration)
            assertTrue(profile.largeText)
            assertEquals(AssistantInput.VOICE_FIRST, profile.assistantInput)
            assertEquals(listOf(need.mode), AssistancePersonalization.recommendedModes(profile))
            assertEquals(need.mode, AssistancePersonalization.preferredMode(profile))
        }
    }

    @Test fun hearingNeedsUseTextAndVibrationFirst() {
        for (needs in listOf(setOf(AssistanceNeed.HEARING),
            setOf(AssistanceNeed.HEARING, AssistanceNeed.MOBILITY))) {
            val profile = AssistancePersonalization.apply(Profile(), needs, true)
            assertFalse(profile.speech)
            assertTrue(profile.vibration)
            assertTrue(profile.largeText)
            assertEquals(AssistantInput.TEXT_FIRST, profile.assistantInput)
        }
    }

    @Test fun combinedVisionAndHearingUseTouchFirstAndVibration() {
        val profile = AssistancePersonalization.apply(Profile(),
            setOf(AssistanceNeed.VISION, AssistanceNeed.HEARING, AssistanceNeed.MOBILITY), true)
        assertFalse(profile.speech)
        assertTrue(profile.vibration)
        assertFalse(profile.largeText)
        assertEquals(AssistantInput.HAPTIC_FIRST, profile.assistantInput)
        assertEquals(listOf(Mode.GUIDE, Mode.SOUND, Mode.CONTROL),
            AssistancePersonalization.recommendedModes(profile))
        assertNull(AssistancePersonalization.preferredMode(profile))
        val deafblind = AssistancePersonalization.apply(Profile(),
            setOf(AssistanceNeed.VISION, AssistanceNeed.HEARING), true)
        assertEquals(AssistantInput.HAPTIC_FIRST, deafblind.assistantInput)
        assertEquals(listOf(Mode.GUIDE, Mode.SOUND), AssistancePersonalization.recommendedModes(deafblind))
    }

    @Test fun choosingNeedsCanPreserveExistingPreferencesExactly() {
        val original = Profile(language = "hi-IN", speech = true, vibration = false,
            largeText = false, sensitivity = 0.8f, gestureSize = 0.6f, holdMs = 900,
            smile = GestureAction.HOME, headTurn = GestureAction.SCROLL_DOWN,
            assistantInput = AssistantInput.VOICE_FIRST)
        val needs = setOf(AssistanceNeed.HEARING)
        assertEquals(original.copy(assistanceNeeds = needs),
            AssistancePersonalization.apply(original, needs, false))
        val suggested = AssistancePersonalization.apply(original, needs, true)
        assertEquals(original.language, suggested.language)
        assertEquals(original.sensitivity, suggested.sensitivity)
        assertEquals(original.gestureSize, suggested.gestureSize)
        assertEquals(original.holdMs, suggested.holdMs)
        assertEquals(original.smile, suggested.smile)
        assertEquals(original.headTurn, suggested.headTurn)
    }

    @Test fun noChosenNeedKeepsGeneralToolsAndExistingDefaults() {
        val profile = Profile(speech = false)
        assertEquals(profile, AssistancePersonalization.apply(profile, emptySet(), true))
        assertEquals(listOf(Mode.GUIDE, Mode.SOUND, Mode.CONTROL),
            AssistancePersonalization.recommendedModes(profile))
        assertNull(AssistancePersonalization.preferredMode(profile))
    }
}
