package org.guideagent.modules.guide

import org.guideagent.core.FeedbackEvent
import org.guideagent.core.Haptic
import org.guideagent.core.Priority
import kotlin.math.round

enum class Direction(val spoken: String) { LEFT("left"), AHEAD("ahead"), RIGHT("right") }

data class Obstacle(val label: String, val direction: Direction, val metres: Float, val inPath: Boolean,
                    val ttcSeconds: Float? = null) {
    fun approaching() = inPath && ttcSeconds != null && ttcSeconds.isFinite() && ttcSeconds in 0.01f..1.8f
}

/** Each column represents a different camera ray. A farther named object must not mask a near return. */
internal fun supportedObstruction(x: Float, samples: List<Float>, obstacles: List<Obstacle>, stopRange: Float): Obstacle? {
    if (samples.size < 2) return null
    val distance = samples.sorted()[samples.size / 2]
    if (distance > stopRange && obstacles.any { it.inPath && it.metres <= 1.3f }) return null
    return Obstacle("possible obstruction", directionFromCenter(x), distance, true)
}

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
        val valid = obstacles.filter { it.metres.isFinite() && it.metres >= 0.15f &&
            (it.metres <= limit || it.metres <= 6f && it.approaching()) }
        val nearest = valid.maxByOrNull { risk(it, stopRange) }
        if (nearest == null) {
            previousObstacle = null
            previousBand = null
            return null
        }
        if (nearest.metres < 0.5f || nearest.inPath && nearest.metres <= stopRange || nearest.approaching()) {
            previousObstacle = null
            if (nearest.approaching() && nearest.metres > stopRange)
                return FeedbackEvent("closing-${nearest.direction}", Priority.DANGER,
                    "STOP, closing obstacle ${nearest.direction.spoken}", 50f + risk(nearest, stopRange), Haptic.STOP, nearest.direction.pan)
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
        val collision = obstacle.metres < 0.5f || obstacle.inPath && obstacle.metres <= stopRange || obstacle.approaching()
        val closingRisk = if (obstacle.approaching()) 1f / obstacle.ttcSeconds!!.coerceAtLeast(0.20f) else 0f
        return (if (collision) 100f else 0f) + (if (obstacle.inPath) 1.7f else 1f) / obstacle.metres + closingRisk
    }
}

