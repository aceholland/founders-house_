package org.guideagent.modules.extended

import org.guideagent.modules.guide.Direction
import org.guideagent.modules.guide.SceneObservation
import org.guideagent.modules.guide.SceneSnapshot
import org.guideagent.modules.guide.SceneSource
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

internal fun SceneSnapshot.metricDistance(objectSeen: SceneObservation): Float? =
    objectSeen.metres?.takeIf { source == SceneSource.GUIDE && it.isFinite() && it in 0.15f..8f }

internal fun sceneDistancePhrase(metres: Float): String {
    val tenths = (metres * 10).roundToInt()
    val number = if (tenths % 10 == 0) (tenths / 10).toString()
        else "${tenths / 10}.${tenths % 10}"
    return "about $number ${if (tenths == 10) "metre" else "metres"}"
}

/** Recovers the observations in the original deterministic scene-memory format. */
internal fun parseLegacyScene(summary: String, capturedAt: Long): SceneSnapshot? {
    val lines = summary.lines()
    val source = when (lines.firstOrNull()) {
        "Guide frame." -> SceneSource.GUIDE
        "Rear camera snapshot." -> SceneSource.CAMERA
        else -> return null
    }
    val expected = when (val count = lines.getOrNull(1)) {
        "No objects recognized in this frame." -> 0
        "One object detected." -> 1
        else -> Regex("^(\\d+) objects detected\\.$").matchEntire(count.orEmpty())
            ?.groupValues?.get(1)?.toIntOrNull() ?: return null
    }
    if (expected !in 0..12) return null
    val observations = lines.drop(2).filter { it != "Distances unavailable for this frame." }.map { line ->
        val match = Regex("^(.+), (left|ahead|right)(?:, about (\\d+(?:\\.\\d+)?) metres?|, distance unavailable)?\\.$")
            .matchEntire(line) ?: return null
        val direction = Direction.entries.firstOrNull { it.spoken == match.groupValues[2] } ?: return null
        val metres = match.groupValues[3].toFloatOrNull()?.takeIf {
            source == SceneSource.GUIDE && it.isFinite() && it in 0.15f..8f
        }
        SceneObservation(match.groupValues[1].lowercase(Locale.ROOT), direction, metres)
    }
    if (observations.size != expected) return null
    return SceneSnapshot(capturedAt, source, observations)
}

internal sealed interface SceneChange {
    val label: String
    data class Count(override val label: String, val earlier: Int, val current: Int) : SceneChange
    data class Directions(override val label: String, val earlier: Map<Direction, Int>,
                          val current: Map<Direction, Int>) : SceneChange
    data class EstimatedDistance(override val label: String, val earlier: Float, val current: Float) : SceneChange
}

internal data class SceneComparison(val changes: List<SceneChange>, val comparedDistance: Boolean) {
    fun description(): String {
        if (changes.isEmpty()) return "No difference was detected in the recognized object counts, directions or comparable distance estimates." +
            if (comparedDistance) "" else "\nNo matching single-object detections had metric depth in both views."
        return buildString {
            append("Differences between the earlier saved view and this view.")
            for (change in changes) {
                val label = change.label.replaceFirstChar { it.uppercase() }
                val line = when (change) {
                    is SceneChange.Count -> when {
                        change.earlier == 0 -> "$label newly recognized, ${change.current} detected."
                        change.current == 0 -> "$label was previously recognized, with no matching detection in this frame."
                        else -> "$label detections changed from ${change.earlier} to ${change.current}."
                    }
                    is SceneChange.Directions -> "$label directions were ${directions(change.earlier)}, and are ${directions(change.current)} in this frame."
                    is SceneChange.EstimatedDistance -> "$label distance was estimated at ${sceneDistancePhrase(change.earlier)} earlier and ${sceneDistancePhrase(change.current)} in this frame."
                }
                append("\n$line")
            }
            if (!comparedDistance) append("\nNo matching single-object detections had metric depth in both views.")
        }
    }

    private fun directions(counts: Map<Direction, Int>): String =
        Direction.entries.mapNotNull { direction ->
            counts[direction]?.let { "$it ${direction.spoken}" }
        }.joinToString(", ")
}

/** Compares labels and camera-relative observations, with no assumption of object-instance identity. */
internal fun compareSceneSnapshots(previous: SceneSnapshot, current: SceneSnapshot): SceneComparison {
    val earlierGroups = previous.objects.groupBy { it.label.lowercase(Locale.ROOT) }
    val currentGroups = current.objects.groupBy { it.label.lowercase(Locale.ROOT) }
    var comparedDistance = false
    val changes = buildList {
        for (label in (earlierGroups.keys + currentGroups.keys).sorted()) {
            val earlier = earlierGroups[label].orEmpty()
            val now = currentGroups[label].orEmpty()
            if (earlier.size != now.size) add(SceneChange.Count(label, earlier.size, now.size))
            if (earlier.isEmpty() || now.isEmpty()) continue
            val earlierDirections = earlier.groupingBy { it.direction }.eachCount()
            val directions = now.groupingBy { it.direction }.eachCount()
            if (earlierDirections != directions) add(SceneChange.Directions(label, earlierDirections, directions))
            // Multiple same-label detections cannot be associated across separate viewpoints.
            if (earlier.size == 1 && now.size == 1) {
                val oldDistance = previous.metricDistance(earlier.single())
                val newDistance = current.metricDistance(now.single())
                if (oldDistance != null && newDistance != null) {
                    comparedDistance = true
                    if (abs(oldDistance - newDistance) >= 0.5f) {
                        add(SceneChange.EstimatedDistance(label, oldDistance, newDistance))
                    }
                }
            }
        }
    }
    return SceneComparison(changes, comparedDistance)
}
