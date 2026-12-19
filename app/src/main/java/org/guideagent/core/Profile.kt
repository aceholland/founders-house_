package org.guideagent.core

enum class Mode { IDLE, GUIDE, SOUND, CONTROL }
enum class GestureAction { CLICK, BACK, HOME, SCROLL_DOWN, NONE, VOICE_WORKFLOWS, START_GUIDE, START_SOUND, TRUSTED_CONTACT }

enum class GuideAid(
    val title: String,
    val minBodyWidthCm: Int,
    val maxRiseMetres: Float,
    val maxDropMetres: Float,
    val maxSlope: Float,
    val headHeightMetres: Float
) {
    ON_FOOT("Walking or white cane", 60, 0.16f, 0.20f, 0.14f, 1.9f),
    SUPPORT_CANE("Support cane or crutches", 75, 0.11f, 0.13f, 0.10f, 1.9f),
    WALKER("Walker", 80, 0.06f, 0.08f, 0.06f, 1.9f),
    MANUAL_WHEELCHAIR("Manual wheelchair", 85, 0.06f, 0.08f, 0.06f, 1.5f),
    POWER_WHEELCHAIR("Power wheelchair", 90, 0.06f, 0.08f, 0.08f, 1.5f)
}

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
    val keepRequestHistory: Boolean = true,
    val guideAid: GuideAid = GuideAid.ON_FOOT,
    val guideWidthCm: Int = 70,
    val guideMountCm: Int = 100,
    val spatialTones: Boolean = false,
    val brailleAlerts: Boolean = false,
    val dwellClick: Boolean = false,
    val dwellMs: Int = 1200
)

