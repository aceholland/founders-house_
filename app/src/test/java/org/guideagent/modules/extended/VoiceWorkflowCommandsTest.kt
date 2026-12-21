package org.guideagent.modules.extended

import org.guideagent.core.AdditionalTool
import org.guideagent.core.Mode
import org.junit.Assert.*
import org.junit.Test

class VoiceWorkflowCommandsTest {
    private val challenge = IssuedVoiceChallenge("i am ready to use this phone river garden orange cloud lemon", 1000)

    @Test fun requiresFullChallengeAndAnExactApprovedCommand() {
        val request = VoiceWorkflowCommands.parseRequest(challenge, challenge.phrase + " read text")
        assertEquals(VoiceWorkflowAction.OpenTool(AdditionalTool.READ), request?.action)
        assertEquals(VoiceWorkflowAction.StartMode(Mode.GUIDE),
            VoiceWorkflowCommands.parseRequest(challenge, challenge.phrase + " start guide")?.action)
        assertEquals(VoiceWorkflowAction.PreparePayment,
            VoiceWorkflowCommands.parseRequest(challenge, challenge.phrase + " prepare payment")?.action)
        assertEquals(VoiceWorkflowAction.Navigate("settings"),
            VoiceWorkflowCommands.parseRequest(challenge, challenge.phrase + " open settings")?.action)
        assertEquals(VoiceWorkflowAction.Navigate("trusted message"),
            VoiceWorkflowCommands.parseRequest(challenge, challenge.phrase + " prepare help message")?.action)
        assertEquals(VoiceWorkflowAction.Navigate("phone"),
            VoiceWorkflowCommands.parseRequest(challenge, challenge.phrase + " open phone")?.action)
        assertNull(VoiceWorkflowCommands.parseRequest(challenge, "prepare help call"))
        assertNull(VoiceWorkflowCommands.parseRequest(challenge, challenge.phrase + " send message now"))
        assertNull(VoiceWorkflowCommands.parseRequest(challenge, "prepare payment"))
        assertNull(VoiceWorkflowCommands.parseRequest(challenge, challenge.phrase + " approve payment"))
        assertNull(VoiceWorkflowCommands.parseRequest(challenge, challenge.phrase + " prepare payment click confirm"))
        assertNull(VoiceWorkflowCommands.parseRequest(challenge, challenge.phrase.replace("river", "winter") + " read text"))
    }

    @Test fun enrollmentRequiresThePhraseAndNothingElse() {
        assertTrue(VoiceWorkflowCommands.matchesEnrollment(challenge, challenge.phrase.uppercase()))
        assertFalse(VoiceWorkflowCommands.matchesEnrollment(challenge, challenge.phrase + " read text"))
        assertFalse(VoiceWorkflowCommands.matchesEnrollment(challenge, challenge.phrase.replace("orange", "garden")))
    }

    @Test fun registrationCommandsIdentifyTheChosenFormAndRequireTheWholeChallenge() {
        val hospital = org.guideagent.core.AdditionalTool.HOSPITAL_REGISTRATION
        val client = org.guideagent.core.AdditionalTool.CLIENT_REGISTRATION
        for (tool in listOf(hospital, client)) {
            val command = requireNotNull(VoiceWorkflowCommands.registrationCommand(tool))
            assertEquals(VoiceWorkflowAction.FillRegistration(tool),
                VoiceWorkflowCommands.parseRequest(challenge, challenge.phrase + " " + command)?.action)
            assertNull(VoiceWorkflowCommands.parseRequest(challenge, command))
        }
        assertNotEquals(VoiceWorkflowCommands.registrationCommand(hospital), VoiceWorkflowCommands.registrationCommand(client))
    }

    @Test fun challengeExpiresWithMonotonicTime() {
        assertFalse(challenge.isFresh(999))
        assertTrue(challenge.isFresh(1000 + 89_999))
        assertFalse(challenge.isFresh(1000 + 90_000))
        val fresh = VoiceWorkflowCommands.issue(10_000)
        assertEquals(12, fresh.phrase.split(' ').size)
        assertEquals(5, fresh.phrase.split(' ').takeLast(5).distinct().size)
    }
}
