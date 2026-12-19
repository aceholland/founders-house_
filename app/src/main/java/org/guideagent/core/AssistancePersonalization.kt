package org.guideagent.core

enum class AssistanceNeed(val title: String, val mode: Mode) {
    VISION("Vision assistance", Mode.GUIDE),
    HEARING("Hearing assistance", Mode.SOUND),
    MOBILITY("Hands-free assistance", Mode.CONTROL)
}

enum class AssistantInput { VOICE_FIRST, TEXT_FIRST }

/** Explicit, editable support choices; multiple needs can be selected together. */
object AssistancePersonalization {
    fun apply(profile: Profile, needs: Set<AssistanceNeed>, suggestDefaults: Boolean): Profile {
        val updated = profile.copy(assistanceNeeds = needs.toSet())
        if (!suggestDefaults || needs.isEmpty()) return updated
        val hearing = AssistanceNeed.HEARING in needs
        return updated.copy(
            speech = !hearing,
            vibration = true,
            largeText = true,
            assistantInput = if (hearing) AssistantInput.TEXT_FIRST else AssistantInput.VOICE_FIRST
        )
    }

    fun recommendedModes(profile: Profile): List<Mode> {
        if (profile.assistanceNeeds.isEmpty()) return listOf(Mode.GUIDE, Mode.SOUND, Mode.CONTROL)
        return AssistanceNeed.entries.filter { it in profile.assistanceNeeds }.map { it.mode }
    }

    fun preferredMode(profile: Profile): Mode? = profile.assistanceNeeds.singleOrNull()?.mode

    fun summary(profile: Profile): String = AssistanceNeed.entries
        .filter { it in profile.assistanceNeeds }
        .joinToString(" · ") { it.title }
        .ifEmpty { "All assistance tools" }
}
