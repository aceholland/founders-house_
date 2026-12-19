package org.guideagent.core

enum class AssistanceNeed(val title: String, val mode: Mode) {
    VISION("Vision assistance", Mode.GUIDE),
    HEARING("Hearing assistance", Mode.SOUND),
    MOBILITY("Hands-free assistance", Mode.CONTROL)
}

enum class AssistantInput(val title: String) {
    VOICE_FIRST("Voice first"),
    TEXT_FIRST("Text first"),
    HAPTIC_FIRST("Touch and vibration first")
}

/** Explicit, editable support choices; multiple needs can be selected together. */
object AssistancePersonalization {
    fun apply(profile: Profile, needs: Set<AssistanceNeed>, suggestDefaults: Boolean): Profile {
        val updated = profile.copy(assistanceNeeds = needs.toSet())
        if (!suggestDefaults || needs.isEmpty()) return updated
        val hearing = AssistanceNeed.HEARING in needs
        val deafblind = hearing && AssistanceNeed.VISION in needs
        return updated.copy(
            speech = !hearing,
            vibration = true,
            largeText = !deafblind,
            brailleAlerts = deafblind,
            assistantInput = when {
                deafblind -> AssistantInput.HAPTIC_FIRST
                hearing -> AssistantInput.TEXT_FIRST
                else -> AssistantInput.VOICE_FIRST
            }
        )
    }

    /** Accept explicit setup choices only, including combinations such as "vision and hearing". */
    fun spokenChoices(request: String): Set<AssistanceNeed> {
        val words = request.lowercase().replace("deafblind", "deaf blind").split(Regex("[^a-z]+"))
            .filter { it.isNotBlank() && it !in setOf("please", "and", "i", "am", "need", "help", "with", "assistance") }
        val selected = mutableSetOf<AssistanceNeed>()
        for (word in words) selected += when (word) {
            "seeing", "vision", "blind" -> AssistanceNeed.VISION
            "hearing", "deaf" -> AssistanceNeed.HEARING
            "moving", "mobility" -> AssistanceNeed.MOBILITY
            else -> return emptySet()
        }
        return selected
    }

    fun recommendedModes(profile: Profile): List<Mode> {
        if (profile.assistanceNeeds.isEmpty()) return listOf(Mode.GUIDE, Mode.SOUND, Mode.CONTROL)
        val modes = AssistanceNeed.entries.filter { it in profile.assistanceNeeds }.map { it.mode }
        return if (AssistanceNeed.MOBILITY in profile.assistanceNeeds && profile.guideAid != GuideAid.ON_FOOT)
            (listOf(Mode.GUIDE) + modes).distinct()
        else modes
    }

    fun preferredMode(profile: Profile): Mode? = profile.assistanceNeeds.singleOrNull()?.mode

    fun summary(profile: Profile): String {
        val needs = profile.assistanceNeeds
        if (AssistanceNeed.VISION in needs && AssistanceNeed.HEARING in needs) {
            return if (AssistanceNeed.MOBILITY in needs)
                "Vision and hearing assistance · Hands-free assistance"
            else "Vision and hearing assistance"
        }
        return AssistanceNeed.entries.filter { it in needs }
            .joinToString(" · ") { it.title }
            .ifEmpty { "All assistance tools" }
    }
}
