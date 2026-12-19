package org.guideagent.assistant

import org.guideagent.core.Mode
import org.guideagent.core.AdditionalTool
import org.guideagent.core.Profile
import org.guideagent.modules.guide.Direction
import java.util.Locale

enum class FeedbackChannel { SPEECH, VIBRATION, LARGE_TEXT }

sealed interface AssistantCommand {
    data class UseTool(val mode: Mode) : AssistantCommand
    data class OpenAdditional(val tool: AdditionalTool) : AssistantCommand
    data class GuideHeading(val direction: Direction) : AssistantCommand
    data class GuideTarget(val label: String) : AssistantCommand
    data object GuideExplain : AssistantCommand
    data object ClearGuideGoal : AssistantCommand
    data object VerifyGuideVoice : AssistantCommand
    data object StartPreferred : AssistantCommand
    data object Stop : AssistantCommand
    data object Status : AssistantCommand
    data object Help : AssistantCommand
    data object Settings : AssistantCommand
    data object Personalize : AssistantCommand
    data object EnableControlService : AssistantCommand
    data object Recenter : AssistantCommand
    data object StartCaptions : AssistantCommand
    data object StopCaptions : AssistantCommand
    data class SetChannel(val channel: FeedbackChannel, val enabled: Boolean) : AssistantCommand {
        fun applyTo(profile: Profile): Profile? {
            val updated = when (channel) {
                FeedbackChannel.SPEECH -> profile.copy(speech = enabled)
                FeedbackChannel.VIBRATION -> profile.copy(vibration = enabled)
                FeedbackChannel.LARGE_TEXT -> profile.copy(largeText = enabled)
            }
            return updated.takeIf { it.speech || it.vibration || it.largeText }
        }
    }
    data class SetSensitivity(val percent: Int) : AssistantCommand
    data object Confirm : AssistantCommand
    data object Decline : AssistantCommand
    data object Clarify : AssistantCommand
    data object Unknown : AssistantCommand
}

/** Explicit commands are routed locally without waiting for a model. */
object AssistantCommands {
    private val modePhrases = mapOf(
        Mode.GUIDE to setOf("guide", "obstacle", "obstacles", "distance", "vision", "walk", "walking",
            "ahead", "in front", "collision", "drop off"),
        Mode.SOUND to setOf("sound", "sounds", "siren", "sirens", "horn", "horns", "doorbell",
            "doorbells", "alarm", "alarms", "knock", "knocks", "hearing", "noise", "noises", "shout", "shouts", "shouting"),
        Mode.CONTROL to setOf("control", "hands free", "head pointer", "head gesture", "head gestures",
            "face gesture", "facial gestures", "face", "smile", "mobility")
    )
    private val toolNames = mapOf(
        Mode.GUIDE to setOf("guide", "guide mode", "guide dog", "guide dog mode", "obstacle detection", "vision assistance", "गाइड मोड",
            "सामने क्या है", "रास्ता बताओ", "बाधाएं बताओ"),
        Mode.SOUND to setOf("sound", "sound mode", "sound alerts", "hearing assistance", "साउंड मोड",
            "आवाज सुनो", "आवाज़ सुनो", "हॉर्न सुनो", "सायरन सुनो"),
        Mode.CONTROL to setOf("control", "control mode", "hands free control", "hands free assistance",
            "mobility assistance", "कंट्रोल मोड", "हाथों के बिना फोन चलाओ")
    )
    private val activationPrefixes = listOf("start ", "activate ", "enable ", "switch to ", "turn on ",
        "begin ", "use ", "select ", "open ")
    private val monitoringPrefixes = listOf("check for ", "check obstacles", "detect ", "scan ",
        "listen for ", "listen to ", "watch for ", "look for ", "alert me ", "tell me when ")
    private val channelPatterns = mapOf(
        "speech" to FeedbackChannel.SPEECH, "voice" to FeedbackChannel.SPEECH,
        "spoken alerts" to FeedbackChannel.SPEECH, "vibration" to FeedbackChannel.VIBRATION,
        "haptics" to FeedbackChannel.VIBRATION, "large text" to FeedbackChannel.LARGE_TEXT,
        "text alerts" to FeedbackChannel.LARGE_TEXT
    )

    fun parse(request: String): AssistantCommand {
        val text = normalize(request)
        if (text.isBlank()) return AssistantCommand.Unknown
        if (text in setOf("yes", "confirm", "do it", "yes please", "हाँ", "हां", "ठीक है")) {
            return AssistantCommand.Confirm
        }
        if (text in setOf("no", "no thanks", "cancel suggestion", "नहीं")) return AssistantCommand.Decline
        if (text in setOf("i can not see", "i can not hear", "i can not use my hands", "i have trouble seeing",
                "i have trouble hearing", "मैं देख नहीं सकता", "मुझे सुनाई नहीं देता")) {
            return AssistantCommand.Personalize
        }
        if (isNegated(text)) return AssistantCommand.Clarify
        if (text in setOf("live captions", "start live captions", "start transcription", "start live transcription",
                "transcribe speech", "transcribe what people are saying", "caption speech", "लाइव कैप्शन चालू करो")) {
            return AssistantCommand.StartCaptions
        }
        if (text in setOf("stop live captions", "stop transcription", "stop live transcription",
                "turn off live captions", "लाइव कैप्शन बंद करो")) return AssistantCommand.StopCaptions
        if (Regex("^(?:stop|pause|cancel|end)(?: (?:the |my |all )?(?:everything|assistance|monitoring|mode|guide(?: dog)?(?: mode)?|sound(?: mode)?|control(?: mode)?|listening(?: for sounds)?|detecting obstacles|camera|microphone))?$").matches(text) ||
            text in setOf("turn off all modes", "turn off guide mode", "turn off guide dog", "turn off guide dog mode", "turn off sound mode", "turn off control mode", "turn off the camera", "turn off the microphone",
                "रुको", "रुकिए", "बंद करो", "बंद करें", "सहायता बंद करो")) return AssistantCommand.Stop

        if (text in setOf("help", "help me", "hello", "hi", "what can you do", "how can you help me",
                "show me what you can do", "मदद", "आप क्या कर सकते हैं", "नमस्ते")) return AssistantCommand.Help
        if (text in setOf("status", "show status", "current alert", "what is the current alert", "repeat alert",
                "what is active", "what is happening", "what are you detecting", "what did you detect",
                "what mode is active", "which mode is active", "स्थिति", "अभी कौन सा मोड है", "अलर्ट बताओ")) {
            return AssistantCommand.Status
        }
        if (text in setOf("start assistance", "start my assistance", "start recommended mode",
                "start my assistant", "start my help", "मेरी सहायता शुरू करो")) return AssistantCommand.StartPreferred
        if (text in setOf("settings", "open settings", "show settings", "modes and settings",
                "show modes", "show all tools", "सेटिंग्स")) return AssistantCommand.Settings
        if (text in setOf("personalize", "personalize my assistant", "customize my assistant",
                "change my assistance", "change my profile", "customize my profile", "accessibility preferences",
                "change my accessibility preferences", "मेरी सहायता बदलो") ||
            listOf("i am blind", "i am visually impaired", "i have low vision", "i am deaf", "i am deafblind",
                "i am deaf blind", "i have both vision and hearing loss", "i am hard of hearing", "i am hearing impaired", "i have hearing loss",
                "i have a mobility impairment", "i have limited mobility", "i have a motor impairment")
                .any { phrase(text, it) }) return AssistantCommand.Personalize
        if (text in setOf("enable accessibility service", "open accessibility settings", "enable hands free service")) {
            return AssistantCommand.EnableControlService
        }
        if (text in setOf("recenter", "recenter pointer", "recenter head pointer", "calibrate pointer",
                "calibrate head pointer", "पॉइंटर रीसेट करो")) return AssistantCommand.Recenter

        val additional = AdditionalTool.entries.firstOrNull { normalize(it.request) == text }
            ?: when {
                text in setOf("more tools", "show more tools", "open more assistance tools", "other tools", "अधिक सहायता उपकरण") ->
                    AdditionalTool.HUB
                text in setOf("voice workflow", "voice automation", "enroll my voice", "register my voice",
                    "voice password", "voice verification", "voice lock") -> AdditionalTool.VOICE_WORKFLOW
                text in setOf("read this", "read text", "read handwriting", "read notes", "read this sign",
                    "scan document", "read document", "read printed text", "यह पढ़ो") -> AdditionalTool.READ
                text in setOf("sign language", "translate signs", "sign to speech", "teach a sign",
                    "two way communication", "translate sign language", "sign communication", "सांकेतिक भाषा") ->
                    AdditionalTool.COMMUNICATE
                text in setOf("sign playback", "show signs", "show sign language avatar", "speech to sign",
                    "caption to sign") -> AdditionalTool.SIGNS
                text in setOf("story", "stories", "tell me a story", "read a story", "sign stories", "story for children",
                    "hearing accessible stories", "kahanii", "कहानी सुनाओ") -> AdditionalTool.STORIES
                text in setOf("describe scene", "describe the scene", "remember this scene", "remember surroundings",
                    "scene memory", "ask about the scene", "आस पास बताओ") || text.startsWith("where did i leave ") ||
                    text.startsWith("where did i last see ") -> AdditionalTool.SCENE
                text in setOf("social cues", "facial cues", "describe expressions", "face expressions") ->
                    AdditionalTool.SOCIAL
                text in setOf("custom sounds", "train sound", "learn a sound", "listen for my name",
                    "name alerts", "name recognition") -> AdditionalTool.SOUND_TRAINER
                text in setOf("accessible route", "accessible places", "wheelchair route", "plan an accessible route",
                    "plan route", "navigation", "find accessible places") -> AdditionalTool.ROUTE
                text in setOf("braille", "read braille", "read in braille", "braille reader") -> AdditionalTool.BRAILLE
                text in setOf("hospital registration", "register at a hospital", "register at the hospital", "hospital check in",
                    "hospital checkin", "check me in at the hospital", "fill hospital form", "fill out a hospital form",
                    "register a patient", "hospital form", "अस्पताल में पंजीकरण") -> AdditionalTool.HOSPITAL_REGISTRATION
                text in setOf("client registration", "register a client", "register a new client", "register client",
                    "client onboarding", "fill client form", "fill out a client form", "ग्राहक पंजीकरण") -> AdditionalTool.CLIENT_REGISTRATION
                text in setOf("kiosk help", "read kiosk", "payment assistance", "prepare payment", "make a payment",
                    "pay a bill", "help me pay", "kiosk check in", "kiosk registration", "read kiosk screen") ->
                    AdditionalTool.KIOSK
                text in setOf("trusted contact", "human help", "contact a trusted person", "call for help", "मदद के लिए संपर्क") ->
                    AdditionalTool.CONTACT
                else -> null
            }
        if (additional != null) return AssistantCommand.OpenAdditional(additional)

        if (text in setOf("describe guide path", "what path can i take", "what are my path options",
                "where can i go", "why did you stop", "is the path clear", "रास्ता समझाओ"))
            return AssistantCommand.GuideExplain
        if (text in setOf("clear guide goal", "cancel guide goal", "stop looking for the target"))
            return AssistantCommand.ClearGuideGoal
        if (text in setOf("verify guide voice", "verified guide request", "verify guide command"))
            return AssistantCommand.VerifyGuideVoice
        val heading = Regex("^(?:guide (?:me )?|check (?:the )?|look )?(left|right|ahead|straight)(?: path| corridor)?$")
            .matchEntire(text)?.groupValues?.get(1)
        if (heading != null) return AssistantCommand.GuideHeading(when (heading) {
            "left" -> Direction.LEFT
            "right" -> Direction.RIGHT
            else -> Direction.AHEAD
        })
        val target = Regex("^(?:find|locate|look for) (?:a |an |the )?(.+)$").matchEntire(text)?.groupValues?.get(1)
        if (target in setOf("chair", "bench", "person", "bicycle", "bus", "car", "motorcycle", "dog",
                "bottle", "traffic light", "stop sign", "suitcase", "backpack", "handbag", "dining table",
                "couch", "bed", "toilet", "sink", "refrigerator", "umbrella", "door", "doorway",
                "opening", "stairs", "curb", "ramp")) {
            return AssistantCommand.GuideTarget(target!!)
        }

        val channel = Regex("^(turn on|turn off|enable|disable|mute|unmute) (?:the )?(.+)$").matchEntire(text)
        if (channel != null) {
            channelPatterns[channel.groupValues[2]]?.let {
                return AssistantCommand.SetChannel(it, channel.groupValues[1] in setOf("turn on", "enable", "unmute"))
            }
        }
        val sensitivity = Regex("^(?:set|change|adjust) (?:guide and sound |guide |sound )?sensitivity (?:to )?(\\d{1,3})(?: ?(?:%|percent))?$")
            .matchEntire(text)
        if (sensitivity != null) {
            val value = sensitivity.groupValues[1].toInt()
            return if (value in 0..100) AssistantCommand.SetSensitivity(value) else AssistantCommand.Clarify
        }

        if (phrase(text, "settings") && listOf("open ", "show ", "check ", "change ", "adjust ")
                .any { text.startsWith(it) }) return AssistantCommand.Settings

        val exactTool = toolNames.entries.firstOrNull { text in it.value }?.key
        if (exactTool != null) return AssistantCommand.UseTool(exactTool)
        if (text in setOf("what is ahead", "what is in front of me", "what do you see", "what can you see",
                "guide me", "guide me ahead", "help me walk", "help me walk safely", "help me avoid obstacles", "check obstacles ahead", "check what is ahead",
                "scan ahead", "check my surroundings")) return AssistantCommand.UseTool(Mode.GUIDE)
        if (text in setOf("what do you hear", "what can you hear", "what sound was that", "what was that sound",
                "listen for sounds", "listen for sound", "listen to the surroundings", "listen to sounds around me", "help me hear sounds")) {
            return AssistantCommand.UseTool(Mode.SOUND)
        }
        if (text in setOf("help me use my phone without hands", "control my phone with my head",
                "control my phone with my face", "help me control my phone hands free")) {
            return AssistantCommand.UseTool(Mode.CONTROL)
        }

        val mentioned = modePhrases.filterValues { words -> words.any { phrase(text, it) } }.keys
        if (mentioned.size > 1) return AssistantCommand.Clarify
        if (mentioned.size == 1) {
            val mode = mentioned.single()
            if (monitoringPrefixes.any { text.startsWith(it) }) return AssistantCommand.UseTool(mode)
            val target = activationPrefixes.firstOrNull { text.startsWith(it) }?.let { prefix ->
                text.removePrefix(prefix).removePrefix("the ").removePrefix("my ")
            }
            if (target != null && (target in toolNames.getValue(mode) ||
                    listOf("mode", "monitoring", "detection", "alerts", "assistance", "checking", "listening", "control")
                        .any { phrase(target, it) })) return AssistantCommand.UseTool(mode)
        }
        return AssistantCommand.Unknown
    }

    fun normalize(request: String): String {
        val text = request.lowercase(Locale.ROOT).replace('’', '\'')
            .replace("don't", "do not").replace("can't", "can not").replace("what's", "what is")
            .replace("i'm", "i am").replace("won't", "will not")
            .replace(Regex("[^\\p{L}\\p{M}\\p{N}%]+"), " ").trim()
        return text.replace(Regex("^(?:(?:hey guide agent|hello guide agent|guide agent|hey guide|please|can you|could you|would you) )+"), "")
            .removeSuffix(" please").trim()
    }

    fun canSuggestFromEmbedding(request: String): Boolean {
        val text = normalize(request)
        return text.length >= 5 && text.any { it in 'a'..'z' } &&
            text.none { it in '\u0900'..'\u097F' } && parse(text) == AssistantCommand.Unknown
    }

    private fun isNegated(text: String): Boolean = listOf("not", "dont", "don t", "never", "without enabling",
        "मत", "नहीं").any { phrase(text, it) }

    private fun phrase(text: String, word: String): Boolean = " $text ".contains(" $word ")
}
