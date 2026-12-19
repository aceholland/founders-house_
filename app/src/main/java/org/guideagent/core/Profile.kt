package org.guideagent.core

import android.content.Context

enum class Mode { IDLE, GUIDE, SOUND, CONTROL }
enum class GestureAction { CLICK, BACK, HOME, SCROLL_DOWN, NONE }

data class Profile(
    val language: String = "en-IN",
    val speech: Boolean = true,
    val vibration: Boolean = true,
    val largeText: Boolean = true,
    val sensitivity: Float = 0.5f,
    val gestureSize: Float = 0.45f,
    val holdMs: Int = 500,
    val smile: GestureAction = GestureAction.CLICK,
    val headTurn: GestureAction = GestureAction.BACK,
    val assistanceNeeds: Set<AssistanceNeed> = emptySet(),
    val assistantInput: AssistantInput = AssistantInput.TEXT_FIRST
)

class ProfileStore(context: Context) {
    private val preferences = context.getSharedPreferences("guide_profile", Context.MODE_PRIVATE)

    fun load(): Profile = Profile(
        language = preferences.getString("language", "en-IN") ?: "en-IN",
        speech = preferences.getBoolean("speech", true),
        vibration = preferences.getBoolean("vibration", true),
        largeText = preferences.getBoolean("largeText", true),
        sensitivity = preferences.getFloat("sensitivity", 0.5f).coerceIn(0f, 1f),
        gestureSize = preferences.getFloat("gestureSize", 0.45f).coerceIn(0.15f, 0.85f),
        holdMs = preferences.getInt("holdMs", 500).coerceIn(200, 1500),
        smile = readAction("smile", GestureAction.CLICK),
        headTurn = readAction("headTurn", GestureAction.BACK),
        assistanceNeeds = AssistanceNeed.entries.filter {
            it.name in preferences.getStringSet("assistanceNeeds", emptySet()).orEmpty()
        }.toSet(),
        assistantInput = AssistantInput.entries.find {
            it.name == preferences.getString("assistantInput", AssistantInput.TEXT_FIRST.name)
        } ?: AssistantInput.TEXT_FIRST
    )

    private fun readAction(key: String, default: GestureAction): GestureAction =
        GestureAction.entries.find { it.name == preferences.getString(key, default.name) } ?: default

    fun save(profile: Profile) {
        preferences.edit().putString("language", profile.language)
            .putBoolean("speech", profile.speech).putBoolean("vibration", profile.vibration)
            .putBoolean("largeText", profile.largeText)
            .putFloat("sensitivity", profile.sensitivity).putFloat("gestureSize", profile.gestureSize)
            .putInt("holdMs", profile.holdMs).putString("smile", profile.smile.name)
            .putString("headTurn", profile.headTurn.name)
            .putStringSet("assistanceNeeds", profile.assistanceNeeds.map { it.name }.toSet())
            .putString("assistantInput", profile.assistantInput.name).apply()
    }

    var introductionAccepted: Boolean
        get() = preferences.getBoolean("introductionAccepted", false)
        set(value) { preferences.edit().putBoolean("introductionAccepted", value).apply() }

    var personalizationCompleted: Boolean
        get() = preferences.getBoolean("personalizationCompleted", false)
        set(value) { preferences.edit().putBoolean("personalizationCompleted", value).apply() }

    val hasSavedProfile: Boolean
        get() = preferences.contains("speech") || preferences.contains("sensitivity")
}

