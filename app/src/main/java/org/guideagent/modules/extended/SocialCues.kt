package org.guideagent.modules.extended

internal data class SocialCueReading(
    val faceCount: Int,
    private val shapesAvailable: Boolean,
    private val cues: List<String> = emptyList()
) {
    val faceDetected: Boolean get() = faceCount > 0

    fun description(): String = when {
        faceCount == 0 -> "No face detected in this frame."
        faceCount >= 3 -> "At least three faces detected. Aim at one face for individual shape cues."
        faceCount > 1 -> "$faceCount faces detected. Aim at one face for individual shape cues."
        !shapesAvailable -> "Face detected. Facial shape cues unavailable for this frame."
        cues.isEmpty() -> "Face detected. No clear smile-like mouth shape, raised eyebrow or open mouth cue."
        else -> "Face detected. ${cues.joinToString(", ").replaceFirstChar { it.uppercase() }}."
    }
}

/** Reports visible facial shapes above a heuristic blendshape threshold. */
internal fun readSocialCues(faceCount: Int, scores: Map<String, Float>): SocialCueReading {
    if (faceCount != 1) return SocialCueReading(faceCount, false)
    val names = listOf("mouthSmileLeft", "mouthSmileRight", "browInnerUp",
        "browOuterUpLeft", "browOuterUpRight", "jawOpen")
    if (names.any { scores[it]?.let { score -> score.isFinite() && score in 0f..1f } != true }) {
        return SocialCueReading(faceCount, false)
    }
    val threshold = 0.55f
    val cues = buildList {
        if (maxOf(scores.getValue("mouthSmileLeft"), scores.getValue("mouthSmileRight")) >= threshold) {
            add("smile-like mouth shape")
        }
        if (maxOf(scores.getValue("browInnerUp"), scores.getValue("browOuterUpLeft"),
                scores.getValue("browOuterUpRight")) >= threshold) {
            add("raised eyebrow shape")
        }
        if (scores.getValue("jawOpen") >= threshold) add("open mouth shape")
    }
    return SocialCueReading(faceCount, true, cues)
}
