package org.guideagent.modules.guide

import org.guideagent.core.FeedbackEvent
import org.guideagent.core.Haptic
import org.guideagent.core.Priority
import kotlin.math.round

enum class Direction(val spoken: String) { LEFT("left"), AHEAD("ahead"), RIGHT("right") }

data class Obstacle(val label: String, val direction: Direction, val metres: Float, val inPath: Boolean)

class GuideRisk {
    private var previousObstacle: Obstacle? = null
    private var previousBand: Float? = null

    fun prioritize(obstacles: List<Obstacle>, possibleDrop: Boolean, sensitivity: Float,
                   stopRange: Float = 0.8f, estimated: Boolean = false): FeedbackEvent? {
        if (possibleDrop) {
            previousObstacle = null
            return FeedbackEvent("drop-off", Priority.DANGER, "STOP, possible drop-off ahead", 100f, Haptic.STOP)
        }
        val limit = 2f + 1.5f * sensitivity.coerceIn(0f, 1f)
        val valid = obstacles.filter { it.metres.isFinite() && it.metres in 0.15f..limit }
        val nearest = valid.maxByOrNull { risk(it, stopRange) }
        if (nearest == null) {
            previousObstacle = null
            previousBand = null
            return null
        }
        if (nearest.metres < 0.5f || nearest.inPath && nearest.metres <= stopRange) {
            previousObstacle = null
            return FeedbackEvent("collision", Priority.DANGER,
                "STOP, ${if (estimated) "possible " else ""}obstacle ${nearest.direction.spoken}",
                50f + risk(nearest, stopRange), Haptic.STOP, nearest.direction.pan)
        }

        val same = previousObstacle?.label == nearest.label && previousObstacle?.direction == nearest.direction
        val band = previousBand?.takeIf { same && kotlin.math.abs(nearest.metres - it) < 0.36f }
            ?: (round(nearest.metres * 2) / 2).coerceAtLeast(0.5f)
        previousBand = band
        previousObstacle = nearest
        val distance = if (band % 1f == 0f) band.toInt().toString() else band.toString()
        val unit = if (band == 1f) "metre" else "metres"
        val haptic = when {
            band <= 1f -> Haptic.VERY_NEAR
            band <= 2f -> Haptic.NEAR
            else -> Haptic.DISTANT
        }
        return FeedbackEvent("obstacle-${nearest.label}-${nearest.direction}${if (estimated) "-estimated" else ""}", Priority.WARNING,
            "${nearest.label.replaceFirstChar { it.uppercase() }}, ${nearest.direction.spoken}, ${if (estimated) "estimated " else ""}$distance $unit",
            risk(nearest, stopRange), haptic, nearest.direction.pan)
    }

    private fun risk(obstacle: Obstacle, stopRange: Float): Float {
        val collision = obstacle.metres < 0.5f || obstacle.inPath && obstacle.metres <= stopRange
        return (if (collision) 100f else 0f) + (if (obstacle.inPath) 1.7f else 1f) / obstacle.metres
    }
}

