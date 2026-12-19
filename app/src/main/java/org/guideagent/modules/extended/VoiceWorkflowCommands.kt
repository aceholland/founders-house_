package org.guideagent.modules.extended

import org.guideagent.core.AdditionalTool
import org.guideagent.core.Mode
import java.security.SecureRandom
import java.util.Collections
import java.util.Locale

internal sealed interface VoiceWorkflowAction {
    data class OpenTool(val tool: AdditionalTool) : VoiceWorkflowAction
    data class FillRegistration(val tool: AdditionalTool) : VoiceWorkflowAction
    data class StartMode(val mode: Mode) : VoiceWorkflowAction
    data class Navigate(val action: String) : VoiceWorkflowAction
    data class GuideInstruction(val request: String) : VoiceWorkflowAction
    data object PreparePayment : VoiceWorkflowAction
}

internal data class VoiceWorkflowRequest(val spokenCommand: String, val action: VoiceWorkflowAction)

internal data class IssuedVoiceChallenge(val phrase: String, val issuedAtMillis: Long) {
    fun isFresh(nowMillis: Long): Boolean = nowMillis - issuedAtMillis in 0L until 90_000L
}

internal object VoiceWorkflowCommands {
    private val challengeWords = listOf("river", "garden", "window", "orange", "paper", "morning",
        "music", "silver", "flower", "yellow", "market", "coffee", "pencil", "mountain",
        "winter", "basket", "ocean", "table", "purple", "bottle", "forest", "sunshine",
        "cloud", "lemon")
    private const val CHALLENGE_PREFIX = "i am ready to use this phone"
    private val random = SecureRandom()
    private val commands = linkedMapOf(
        "read text" to VoiceWorkflowAction.OpenTool(AdditionalTool.READ),
        "describe scene" to VoiceWorkflowAction.OpenTool(AdditionalTool.SCENE),
        "plan route" to VoiceWorkflowAction.OpenTool(AdditionalTool.ROUTE),
        "open communication" to VoiceWorkflowAction.OpenTool(AdditionalTool.COMMUNICATE),
        "open signs" to VoiceWorkflowAction.OpenTool(AdditionalTool.SIGNS),
        "open stories" to VoiceWorkflowAction.OpenTool(AdditionalTool.STORIES),
        "open braille" to VoiceWorkflowAction.OpenTool(AdditionalTool.BRAILLE),
        "open facial cues" to VoiceWorkflowAction.OpenTool(AdditionalTool.SOCIAL),
        "open sound training" to VoiceWorkflowAction.OpenTool(AdditionalTool.SOUND_TRAINER),
        "open trusted contact" to VoiceWorkflowAction.OpenTool(AdditionalTool.CONTACT),
        "hospital registration" to VoiceWorkflowAction.OpenTool(AdditionalTool.HOSPITAL_REGISTRATION),
        "client registration" to VoiceWorkflowAction.OpenTool(AdditionalTool.CLIENT_REGISTRATION),
        "fill hospital form" to VoiceWorkflowAction.FillRegistration(AdditionalTool.HOSPITAL_REGISTRATION),
        "fill client form" to VoiceWorkflowAction.FillRegistration(AdditionalTool.CLIENT_REGISTRATION),
        "start guide" to VoiceWorkflowAction.StartMode(Mode.GUIDE),
        "describe guide path" to VoiceWorkflowAction.GuideInstruction("describe guide path"),
        "check left path" to VoiceWorkflowAction.GuideInstruction("check left path"),
        "check right path" to VoiceWorkflowAction.GuideInstruction("check right path"),
        "check ahead path" to VoiceWorkflowAction.GuideInstruction("check ahead path"),
        "find chair" to VoiceWorkflowAction.GuideInstruction("find chair"),
        "find person" to VoiceWorkflowAction.GuideInstruction("find person"),
        "find bench" to VoiceWorkflowAction.GuideInstruction("find bench"),
        "find traffic light" to VoiceWorkflowAction.GuideInstruction("find traffic light"),
        "find doorway" to VoiceWorkflowAction.GuideInstruction("find doorway"),
        "find curb" to VoiceWorkflowAction.GuideInstruction("find curb"),
        "find ramp" to VoiceWorkflowAction.GuideInstruction("find ramp"),
        "find stairs" to VoiceWorkflowAction.GuideInstruction("find stairs"),
        "repeat guide alert" to VoiceWorkflowAction.GuideInstruction("repeat alert"),
        "start sound" to VoiceWorkflowAction.StartMode(Mode.SOUND),
        "start control" to VoiceWorkflowAction.StartMode(Mode.CONTROL),
        "open settings" to VoiceWorkflowAction.Navigate("settings"),
        "open accessibility settings" to VoiceWorkflowAction.Navigate("accessibility settings"),
        "open display settings" to VoiceWorkflowAction.Navigate("display settings"),
        "open sound settings" to VoiceWorkflowAction.Navigate("sound settings"),
        "open calculator" to VoiceWorkflowAction.Navigate("calculator"),
        "open calendar" to VoiceWorkflowAction.Navigate("calendar"),
        "open alarms" to VoiceWorkflowAction.Navigate("alarms"),
        "open timers" to VoiceWorkflowAction.Navigate("timers"),
        "prepare five minute timer" to VoiceWorkflowAction.Navigate("timer five"),
        "prepare ten minute timer" to VoiceWorkflowAction.Navigate("timer ten"),
        "read settings screen" to VoiceWorkflowAction.Navigate("read settings"),
        "read display settings" to VoiceWorkflowAction.Navigate("read display"),
        "read accessibility settings" to VoiceWorkflowAction.Navigate("read accessibility"),
        "read alarm controls" to VoiceWorkflowAction.Navigate("read alarms"),
        "open phone" to VoiceWorkflowAction.Navigate("phone"),
        "open messages" to VoiceWorkflowAction.Navigate("messages"),
        "prepare help call" to VoiceWorkflowAction.Navigate("trusted call"),
        "prepare help message" to VoiceWorkflowAction.Navigate("trusted message"),
        "go home" to VoiceWorkflowAction.Navigate("home"),
        "go back" to VoiceWorkflowAction.Navigate("back"),
        "scroll down" to VoiceWorkflowAction.Navigate("scroll down"),
        "scroll up" to VoiceWorkflowAction.Navigate("scroll up"),
        "prepare payment" to VoiceWorkflowAction.PreparePayment
    )

    val approvedCommands: List<String> get() = commands.keys.toList()
    fun registrationCommand(tool: AdditionalTool): String? =
        commands.entries.firstOrNull { it.value == VoiceWorkflowAction.FillRegistration(tool) }?.key
    val guideCommands: List<String> get() = commands.filterValues { it is VoiceWorkflowAction.GuideInstruction }.keys.toList()

    // This vocabulary is fixed across all challenges. It never favors the currently issued phrase.
    val recognitionGrammar: List<String> get() =
        challengeWords + CHALLENGE_PREFIX.split(' ') + CHALLENGE_PREFIX + approvedCommands + "[unk]"

    fun issue(nowMillis: Long): IssuedVoiceChallenge {
        val shuffled = challengeWords.toMutableList()
        Collections.shuffle(shuffled, random)
        val phrase = (listOf(CHALLENGE_PREFIX) + shuffled.take(5)).joinToString(" ")
        return IssuedVoiceChallenge(phrase, nowMillis)
    }

    fun matchesEnrollment(challenge: IssuedVoiceChallenge, transcript: String): Boolean =
        normalize(transcript) == normalize(challenge.phrase)

    /** Keep the local recognition-quality gate and require the cloud transcript to agree word for word. */
    fun transcriptsAgree(localTranscript: String, cloudTranscript: String): Boolean =
        normalize(localTranscript).isNotEmpty() && normalize(localTranscript) == normalize(cloudTranscript)

    fun parseRequest(challenge: IssuedVoiceChallenge, transcript: String): VoiceWorkflowRequest? {
        val spoken = normalize(transcript)
        val prefix = "${normalize(challenge.phrase)} "
        if (!spoken.startsWith(prefix)) return null
        val command = spoken.removePrefix(prefix)
        val action = commands[command] ?: return null
        return VoiceWorkflowRequest(command, action)
    }

    private fun normalize(text: String): String =
        text.lowercase(Locale.ROOT).replace(Regex("[^\\p{L}\\p{N}]+"), " ").trim()
}
