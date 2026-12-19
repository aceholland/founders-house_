package org.guideagent.core

enum class Mode { IDLE, GUIDE, SOUND, CONTROL }
enum class GestureAction { CLICK, BACK, HOME, SCROLL_DOWN, NONE, VOICE_WORKFLOWS }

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
    val assistantInput: AssistantInput = AssistantInput.TEXT_FIRST,
    val keepRequestHistory: Boolean = true
)

