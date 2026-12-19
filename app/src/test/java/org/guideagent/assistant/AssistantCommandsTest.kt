package org.guideagent.assistant

import org.guideagent.core.Mode
import org.guideagent.core.AdditionalTool
import org.guideagent.core.Profile
import org.junit.Assert.*
import org.junit.Test

class AssistantCommandsTest {
    @Test fun practicalRequestsUseExistingModes() {
        assertEquals(AssistantCommand.UseTool(Mode.GUIDE), AssistantCommands.parse("Hey Guide Agent, check obstacles ahead please"))
        assertEquals(AssistantCommand.UseTool(Mode.SOUND), AssistantCommands.parse("Listen for vehicle horns"))
        assertEquals(AssistantCommand.UseTool(Mode.SOUND), AssistantCommands.parse("Could you please listen for sirens?"))
        assertEquals(AssistantCommand.UseTool(Mode.CONTROL), AssistantCommands.parse("Start hands-free control"))
        assertEquals(AssistantCommand.UseTool(Mode.GUIDE), AssistantCommands.parse("What's in front of me?"))
        assertEquals(AssistantCommand.UseTool(Mode.SOUND), AssistantCommands.parse("आवाज़ सुनो"))
    }

    @Test fun explicitStopAndPersonalizedStartWorkWithoutModel() {
        assertEquals(AssistantCommand.UseTool(Mode.GUIDE), AssistantCommands.parse("Start guide dog"))
        assertEquals(AssistantCommand.Stop, AssistantCommands.parse("Stop guide dog"))
        assertEquals(AssistantCommand.Clarify, AssistantCommands.parse("Don't start guide dog"))
        assertEquals(AssistantCommand.Stop, AssistantCommands.parse("Stop everything"))
        assertEquals(AssistantCommand.Stop, AssistantCommands.parse("Turn off guide mode"))
        assertEquals(AssistantCommand.Stop, AssistantCommands.parse("Please stop listening"))
        assertEquals(AssistantCommand.StartPreferred, AssistantCommands.parse("Start my assistance"))
        assertEquals(AssistantCommand.Status, AssistantCommands.parse("Repeat alert"))
        assertEquals(AssistantCommand.Personalize, AssistantCommands.parse("I am hard of hearing"))
        assertEquals(AssistantCommand.Personalize, AssistantCommands.parse("I am deafblind"))
        assertEquals(AssistantCommand.Personalize, AssistantCommands.parse("I can't see"))
        assertEquals(AssistantCommand.Settings, AssistantCommands.parse("Open settings"))
        assertEquals(AssistantCommand.Settings, AssistantCommands.parse("Open sound settings"))
    }

    @Test fun negationAndConflictingModesRequireClarification() {
        assertEquals(AssistantCommand.Clarify, AssistantCommands.parse("Don't start guide mode"))
        assertEquals(AssistantCommand.Clarify, AssistantCommands.parse("Start guide and sound"))
        assertFalse(AssistantCommands.canSuggestFromEmbedding("Never turn on the camera"))
        assertFalse(AssistantCommands.canSuggestFromEmbedding("Start guide and sound"))
        assertEquals(AssistantCommand.Unknown, AssistantCommands.parse("What is the capital of India?"))
        assertEquals(AssistantCommand.Unknown, AssistantCommands.parse("Help me learn about hearing loss"))
        assertEquals(AssistantCommand.Confirm, AssistantCommands.parse("yes"))
        assertEquals(AssistantCommand.Decline, AssistantCommands.parse("no"))
    }

    @Test fun administrativeRequestsOpenTheMatchingWorkflow() {
        for (command in listOf("Register a patient", "Hospital check-in", "Please fill out a hospital form")) {
            assertEquals(AssistantCommand.OpenAdditional(AdditionalTool.HOSPITAL_REGISTRATION), AssistantCommands.parse(command))
        }
        assertEquals(AssistantCommand.OpenAdditional(AdditionalTool.CLIENT_REGISTRATION), AssistantCommands.parse("Register a new client"))
        assertEquals(AssistantCommand.OpenAdditional(AdditionalTool.KIOSK), AssistantCommands.parse("Make a payment"))
        assertEquals(AssistantCommand.Clarify, AssistantCommands.parse("Don't register a client"))
    }

    @Test fun expandedToolsRouteFromExplicitRequestsWithoutStartingSensorsImplicitly() {
        AdditionalTool.entries.forEach { tool ->
            assertEquals(AssistantCommand.OpenAdditional(tool), AssistantCommands.parse(tool.request))
        }
        assertEquals(AssistantCommand.OpenAdditional(AdditionalTool.SCENE),
            AssistantCommands.parse("Where did I leave my keys?"))
        assertEquals(AssistantCommand.OpenAdditional(AdditionalTool.VOICE_WORKFLOW),
            AssistantCommands.parse("Register my voice"))
        assertEquals(AssistantCommand.Clarify, AssistantCommands.parse("Do not open kiosk help"))
        assertEquals(AssistantCommand.GuideHeading(org.guideagent.modules.guide.Direction.LEFT),
            AssistantCommands.parse("Guide me left"))
        assertEquals(AssistantCommand.GuideTarget("chair"), AssistantCommands.parse("Find a chair"))
        assertEquals(AssistantCommand.GuideExplain, AssistantCommands.parse("What path can I take?"))
        assertEquals(AssistantCommand.OpenAdditional(AdditionalTool.STORIES), AssistantCommands.parse("Tell me a story"))
    }

    @Test fun everyDisplayedToolNameOpensTheSameScreenByVoiceOrText() {
        for (tool in AdditionalTool.entries) {
            val command = AssistantCommand.OpenAdditional(tool)
            assertEquals(command, AssistantCommands.parse(tool.title))
            assertEquals(command, AssistantCommands.parse("Please open ${tool.title}"))
            assertEquals(AssistantCommand.Clarify, AssistantCommands.parse("Don't open ${tool.title}"))
        }
        assertEquals(AssistantCommand.OpenAdditional(AdditionalTool.STORIES), AssistantCommands.parse("Open stories"))
    }

    @Test fun feedbackCommandsRespectAtLeastOneEnabledChannel() {
        val turnOffSpeech = AssistantCommands.parse("Turn off speech") as AssistantCommand.SetChannel
        assertEquals(FeedbackChannel.SPEECH, turnOffSpeech.channel)
        assertFalse(turnOffSpeech.applyTo(Profile())!!.speech)
        assertNull(turnOffSpeech.applyTo(Profile(speech = true, vibration = false, largeText = false)))
        assertEquals(AssistantCommand.SetSensitivity(75), AssistantCommands.parse("Set sensitivity to 75 percent"))
        assertEquals(AssistantCommand.Clarify, AssistantCommands.parse("Set sensitivity to 200"))
    }

    @Test fun semanticSuggestionsRejectWeakAndAmbiguousScores() {
        assertEquals(Mode.GUIDE, chooseSuggestedMode(mapOf(Mode.GUIDE to 0.81, Mode.SOUND to 0.55, Mode.CONTROL to 0.4)))
        assertNull(chooseSuggestedMode(mapOf(Mode.GUIDE to 0.59, Mode.SOUND to 0.1)))
        assertNull(chooseSuggestedMode(mapOf(Mode.GUIDE to 0.8, Mode.SOUND to 0.77)))
        assertNull(chooseSuggestedMode(mapOf(Mode.GUIDE to Double.NaN, Mode.SOUND to 0.9)))
    }
}
