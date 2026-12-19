package org.guideagent.modules.guide

import org.guideagent.core.FeedbackEvent
import org.guideagent.core.Haptic
import org.guideagent.core.Priority

/** A box centred in one corridor may also block a neighbouring opening. */
internal fun occupiedDirections(measured: List<Pair<GuideDetection, Float>>, horizon: Float): Set<Direction> =
    Direction.entries.filterTo(mutableSetOf()) { direction ->
        measured.any { (box, metres) -> metres <= horizon && box.overlaps(direction) }
    }

/** A detector box with missing range can obscure several directions, even when the floor has good depth. */
internal class UnrangedDetections(private val boxes: List<GuideDetection>) {
    val directions = Direction.entries.filterTo(mutableSetOf()) { direction -> boxes.any { it.overlaps(direction) } }

    fun warning(heading: Direction?): FeedbackEvent? {
        val item = boxes.filter { it.overlaps(Direction.AHEAD) || heading != null && it.overlaps(heading) }
            .maxByOrNull { it.area } ?: return null
        return FeedbackEvent("relative-${item.label}-${item.direction}", Priority.WARNING,
            "${item.label.replaceFirstChar { it.uppercase() }}, ${item.direction.spoken}, distance unavailable.",
            0.2f, Haptic.DISTANT, item.direction.pan)
    }
}
