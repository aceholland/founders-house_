package org.guideagent.assistant

import org.guideagent.core.AssistanceNeed
import org.guideagent.core.FeedbackEvent
import org.guideagent.core.Haptic
import org.guideagent.core.Mode
import org.guideagent.core.Priority
import org.guideagent.core.Profile
import org.junit.Assert.*
import org.junit.Test

class AssistantLanguageTest {
    @Test fun recommendationsFollowExplicitNeeds() {
        val hearing = Profile(assistanceNeeds = setOf(AssistanceNeed.HEARING))
        val reply = AssistantLanguage.help(hearing)
        assertTrue(reply.contains("Listen for sounds"))
        assertFalse(reply.contains("Check obstacles ahead"))
        assertFalse(reply.contains("Start hands-free control"))
    }

    @Test fun sensorStatusUsesOnlyCurrentData() {
        val hazard = FeedbackEvent("obstacle", Priority.WARNING, "Chair, left, 1 metre", 2f, Haptic.NEAR)
        assertTrue(AssistantLanguage.status(Profile(), Mode.GUIDE, hazard, "Guide active").contains(hazard.message))
        val idle = AssistantLanguage.status(Profile(), Mode.IDLE, null, "Sound unavailable. Check microphone access.")
        assertTrue(idle.contains("Sound unavailable"))
        val quiet = AssistantLanguage.status(Profile(), Mode.GUIDE, null, "Depth still warming up.")
        assertTrue(quiet.contains("No active alert"))
        assertTrue(quiet.contains("Depth still warming up"))
    }
}
