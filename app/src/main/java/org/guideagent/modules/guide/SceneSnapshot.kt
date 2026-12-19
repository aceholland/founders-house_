package org.guideagent.modules.guide

import kotlin.math.roundToInt

internal enum class SceneSource { CAMERA, GUIDE }

internal data class SceneObservation(
    val label: String,
    val direction: Direction,
    val metres: Float? = null
)

/** A description of one frame. Only derived text and optional depth estimates are retained. */
internal data class SceneSnapshot(
    val capturedAtMillis: Long,
    val source: SceneSource,
    val objects: List<SceneObservation>
) {
    fun description(): String {
        val count = when (objects.size) {
            0 -> "No objects recognized in this frame."
            1 -> "One object detected."
            else -> "${objects.size} objects detected."
        }
        val hasDepth = objects.any { measuredDistance(it) != null }
        return buildString {
            append(count)
            for (observation in objects) {
                append("\n${observation.label.replaceFirstChar { it.uppercase() }}, ${observation.direction.spoken}")
                val metres = measuredDistance(observation)
                if (metres != null) {
                    val tenths = (metres * 10).roundToInt()
                    val number = if (tenths % 10 == 0) (tenths / 10).toString() else "${tenths / 10}.${tenths % 10}"
                    append(", about $number ${if (tenths == 10) "metre" else "metres"}")
                } else if (hasDepth) {
                    append(", distance unavailable")
                }
                append(".")
            }
            if (!hasDepth) append("\nDistances unavailable for this frame.")
        }
    }

    fun memorySummary(): String {
        val origin = if (source == SceneSource.GUIDE) "Guide frame" else "Rear camera snapshot"
        return "$origin.\n${description()}"
    }

    private fun measuredDistance(observation: SceneObservation): Float? =
        observation.metres?.takeIf { source == SceneSource.GUIDE && it.isFinite() && it in 0.15f..8f }
}

internal fun directionFromCenter(x: Float): Direction = when {
    x < 0.36f -> Direction.LEFT
    x > 0.64f -> Direction.RIGHT
    else -> Direction.AHEAD
}

internal data class RecentGuideFrame(val snapshot: SceneSnapshot, val ageMillis: Long) {
    /** Passive readout only. It must never certify that a path is open. */
    fun viewStatus(): String {
        if (ageMillis !in 0L..1_500L) return "Waiting for a fresh camera image."
        val item = snapshot.objects.firstOrNull { it.direction == Direction.AHEAD }
            ?: snapshot.objects.firstOrNull() ?: return "No object recognized yet."
        return "In view: ${item.label}, ${item.direction.spoken}."
    }
}

/** Allows the Scene tool to reuse the immediately preceding Guide frame after Guide stops. */
internal object RecentGuideScene {
    const val FRESHNESS_MILLIS = 8_000L

    private data class Cached(val snapshot: SceneSnapshot, val capturedElapsedMillis: Long)
    @Volatile private var cached: Cached? = null

    fun publish(capturedAtMillis: Long, capturedElapsedMillis: Long, observations: List<SceneObservation>) {
        cached = Cached(SceneSnapshot(capturedAtMillis, SceneSource.GUIDE, observations.toList()),
            capturedElapsedMillis)
    }

    fun recent(nowElapsedMillis: Long): RecentGuideFrame? {
        val frame = cached ?: return null
        val age = nowElapsedMillis - frame.capturedElapsedMillis
        return if (age in 0L..FRESHNESS_MILLIS) RecentGuideFrame(frame.snapshot, age) else null
    }

    fun clear() { cached = null }
}
