package org.guideagent.assistant

import org.guideagent.core.AssistancePersonalization
import org.guideagent.core.AssistantInput
import org.guideagent.core.FeedbackEvent
import org.guideagent.core.Mode
import org.guideagent.core.Profile
import org.guideagent.core.localizeAlert

/** Short, grounded assistant responses in the same language used for hazard alerts. */
object AssistantLanguage {
    fun choose(profile: Profile, english: String, hindi: String): String =
        if (profile.language.startsWith("hi")) hindi else english

    fun toolName(profile: Profile, mode: Mode): String = when (mode) {
        Mode.IDLE -> choose(profile, "Paused", "रुका हुआ")
        Mode.GUIDE -> choose(profile, "Guide mode", "गाइड मोड")
        Mode.SOUND -> choose(profile, "Sound mode", "साउंड मोड")
        Mode.CONTROL -> choose(profile, "Hands-free control", "हैंड्स-फ्री कंट्रोल")
    }

    fun prompt(profile: Profile, mode: Mode): String = when (mode) {
        Mode.GUIDE -> choose(profile, "Check obstacles ahead", "सामने क्या है")
        Mode.SOUND -> choose(profile, "Listen for sounds", "आवाज़ सुनो")
        Mode.CONTROL -> choose(profile, "Start hands-free control", "हाथों के बिना फोन चलाओ")
        Mode.IDLE -> choose(profile, "Stop assistance", "सहायता बंद करो")
    }

    fun help(profile: Profile): String {
        val requests = AssistancePersonalization.recommendedModes(profile).joinToString(", ") { "“${prompt(profile, it)}”" }
        if (profile.assistantInput == AssistantInput.HAPTIC_FIRST) {
            return choose(profile,
                "Use the touch controls to choose a tool, feel its vibration, start it, repeat an alert or stop assistance. Choose More assistance tools for reading and communication.",
                "मोड चुनने, उसका कंपन महसूस करने, शुरू करने, अलर्ट दोहराने या सहायता रोकने के लिए स्पर्श नियंत्रण का उपयोग करें।")
        }
        return choose(profile,
            "Try $requests. Start live captions, ask for the current alert, open more assistance tools, change your preferences or say Stop at any time.",
            "$requests आज़माएँ। लाइव कैप्शन शुरू करें, अभी का अलर्ट पूछें, अधिक सहायता टूल खोलें, सहायता की सेटिंग बदलें या रुकिए कहें।")
    }

    fun status(profile: Profile, mode: Mode, alert: FeedbackEvent?, sensorStatus: String): String {
        val heading = toolName(profile, mode)
        if (alert != null) {
            return choose(profile, "$heading. Current alert: ${localizeAlert(alert, profile.language)}.",
                "$heading। अभी का अलर्ट: ${localizeAlert(alert, profile.language)}।")
        }
        if (mode == Mode.IDLE) {
            val paused = choose(profile, "All assistance modes are paused.", "सभी सहायता मोड रुके हुए हैं।")
            return if (sensorStatus.startsWith("Paused") || sensorStatus.startsWith("Select a mode")) paused
                else "$paused $sensorStatus"
        }
        val current = choose(profile, "No active alert.", "अभी कोई सक्रिय अलर्ट नहीं है।")
        return "$heading. $sensorStatus $current"
    }
}
