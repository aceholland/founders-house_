/*
 * The user-centred clearance grid adapts the approach in Google Research Project
 * Guideline, environment/obstacle_utils.cc (Copyright 2023 Google LLC, Apache-2.0).
 * It adds continuous metric swept-width checks, floor evidence and mobility preferences.
 */
package org.guideagent.modules.guide

import org.guideagent.core.FeedbackEvent
import org.guideagent.core.GuideAid
import org.guideagent.core.Haptic
import org.guideagent.core.Priority
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

internal data class GroundPoint(val lateral: Float, val forward: Float, val height: Float, val imageY: Float)

internal data class MobilityEnvelope(
    val aid: GuideAid,
    val widthMetres: Float,
    val speedMetresPerSecond: Float
) {
    // Width is the user's device/body width plus observation uncertainty and side clearance.
    val clearanceWidth: Float = widthMetres.coerceIn(aid.minBodyWidthCm / 100f, 2f) + 0.30f
    val stopRange: Float = (0.75f + speedMetresPerSecond.coerceIn(0f, 2f) * 0.65f).coerceAtMost(2f)
    val horizon: Float = (stopRange + 0.8f).coerceAtLeast(1.8f)
}

internal enum class TerrainKind(val wording: String) {
    DROP("possible drop-off"), RISE("possible step or raised surface"),
    OVERHEAD("overhead obstruction"), STEEP("possible steep slope"), OBSTACLE("obstacle")
}

internal data class TerrainHazard(val kind: TerrainKind, val direction: Direction, val distance: Float)
internal data class CorridorAssessment(
    val direction: Direction,
    val hazards: List<TerrainHazard>,
    val observedGround: Boolean,
    val containsBlockingDetection: Boolean = false
) {
    val hazard = hazards.minByOrNull { it.distance - if (it.kind == TerrainKind.DROP) 0.25f else 0f }
    val hasClearanceEvidence get() = observedGround && hazards.isEmpty() && !containsBlockingDetection
}

internal data class GuideAssessment(
    val corridors: List<CorridorAssessment>,
    val hazardEvent: FeedbackEvent?,
    val alternative: Direction?,
    val requestedDirection: Direction?,
    val confirmedTerrain: TerrainHazard? = null
) {
    fun optionsSummary(): String {
        if (hazardEvent?.priority == Priority.DANGER) return hazardEvent.message
        val options = corridors.filter { it.hasClearanceEvidence }.map { it.direction.spoken }
        if (requestedDirection != null && requestedDirection.spoken !in options) {
            return "The requested ${requestedDirection.spoken} direction has insufficient clearance evidence. Stop and check."
        }
        return when {
            options.isEmpty() -> "No observed corridor has sufficient clearance evidence. Stop and check."
            else -> "Ground and space observed ${options.joinToString(" or ")}. Check with your mobility aid before moving."
        }
    }
}

/**
 * Candidate directions are assessed using the user's swept footprint for a short horizon.
 * Missing ground samples are unknown. Two coherent observations gate isolated depth artifacts.
 */
internal class GuideGeometry {
    private var lastAlternative: Direction? = null
    private var alternativeFrames = 0
    private var previousDrops: Map<Direction, Float> = emptyMap()
    private var previousObservationAt: Long? = null

    fun reset() {
        lastAlternative = null
        alternativeFrames = 0
        previousDrops = emptyMap()
        previousObservationAt = null
    }

    fun assess(points: List<GroundPoint>, floorKnown: Boolean, envelope: MobilityEnvelope,
               intent: Direction? = null, observedAtMillis: Long = System.nanoTime() / 1_000_000L,
               unresolvedDirections: Set<Direction> = emptySet()): GuideAssessment {
        val valid = points.filter { it.lateral.isFinite() && it.forward.isFinite() &&
            it.height.isFinite() && it.forward in 0.15f..4f }
        val corridors = Direction.entries.map { direction ->
            val corridor = assessCorridor(valid, floorKnown, envelope, direction)
            if (direction in unresolvedDirections) corridor.copy(containsBlockingDetection = true) else corridor
        }
        val centre = corridors.first { it.direction == Direction.AHEAD }
        val followsPrevious = previousObservationAt?.let { observedAtMillis - it in 1L..500L } == true
        val confirmedDrops = confirmDrops(corridors, observedAtMillis, envelope.speedMetresPerSecond)
        val confirmed = corridors.asSequence()
            .filter { it.direction == Direction.AHEAD || it.direction == intent }
            .flatMap { it.hazards }
            .filter { it.kind != TerrainKind.DROP || it.direction in confirmedDrops }
            .maxWithOrNull(compareBy<TerrainHazard> { it.kind == TerrainKind.DROP }
                .thenBy { -it.distance }.thenBy { it.direction == Direction.AHEAD })
        val event = confirmed?.let { hazardEvent(it, envelope) }
        val sides = corridors.filter { it.direction != Direction.AHEAD && it.hasClearanceEvidence }
        val alternative = when {
            centre.hazard == null -> null
            intent != null && intent != Direction.AHEAD -> sides.firstOrNull { it.direction == intent }?.direction
            sides.size == 1 -> sides.single().direction
            else -> null
        }
        alternativeFrames = if (followsPrevious && alternative != null && alternative == lastAlternative)
            alternativeFrames + 1 else 1
        lastAlternative = alternative
        return GuideAssessment(corridors, event, alternative?.takeIf {
            alternativeFrames >= 3 && event?.priority != Priority.DANGER
        }, intent, confirmed)
    }

    private fun confirmDrops(corridors: List<CorridorAssessment>, observedAtMillis: Long, speed: Float): Set<Direction> {
        val drops = corridors.mapNotNull { corridor ->
            corridor.hazards.firstOrNull { it.kind == TerrainKind.DROP }?.let { it.direction to it.distance }
        }.toMap()
        val previousAt = previousObservationAt
        val elapsed = previousAt?.let { observedAtMillis - it } ?: 0L
        // Allow sampling variation and the distance this user could have moved between captures.
        val confirmed = drops.filter { (direction, distance) ->
            val previous = previousDrops[direction]
            distance <= 0.70f || (previous != null && elapsed in 1L..500L &&
                abs(distance - previous) <= 0.30f + speed.coerceIn(0f, 2f) * elapsed / 1000f)
        }.keys
        if (previousAt == null || observedAtMillis > previousAt) {
            previousObservationAt = observedAtMillis
            previousDrops = drops
        } else {
            previousDrops = emptyMap()
        }
        return confirmed
    }

    private fun assessCorridor(points: List<GroundPoint>, floorKnown: Boolean,
                               envelope: MobilityEnvelope, direction: Direction): CorridorAssessment {
        val angle = when (direction) {
            Direction.LEFT -> -0.42f
            Direction.AHEAD -> 0f
            Direction.RIGHT -> 0.42f
        }
        val c = cos(angle)
        val s = sin(angle)
        val half = envelope.clearanceWidth / 2f
        val candidates = points.map { p ->
            p.copy(lateral = p.lateral * c - p.forward * s, forward = p.forward * c + p.lateral * s)
        }.filter { abs(it.lateral) <= half && it.forward in 0.20f..envelope.horizon }
        if (candidates.isEmpty()) return CorridorAssessment(direction, emptyList(), false)
        val aid = envelope.aid
        val clusters = mutableMapOf<TerrainKind, MutableList<GroundPoint>>()
        fun add(kind: TerrainKind, point: GroundPoint) {
            clusters.getOrPut(kind) { mutableListOf() }.add(point)
        }
        val ground = mutableListOf<GroundPoint>()
        for (p in candidates) {
            if (!floorKnown) {
                // Without a floor reference the depth geometry cannot establish walkable space.
                continue
            }
            when {
                p.height < -aid.maxDropMetres && p.imageY >= 0.48f -> add(TerrainKind.DROP, p)
                p.height in -0.07f..0.07f -> ground += p
                p.height > aid.maxRiseMetres && p.height < 0.45f && p.imageY >= 0.42f ->
                    add(TerrainKind.RISE, p)
                p.height >= aid.headHeightMetres * 0.64f && p.height <= aid.headHeightMetres + 0.25f ->
                    add(TerrainKind.OVERHEAD, p)
                p.height > maxOf(0.09f, aid.maxRiseMetres) && p.height < aid.headHeightMetres + 0.25f ->
                    add(TerrainKind.OBSTACLE, p)
            }
        }
        val slope = if (floorKnown) steepSurface(candidates, aid.maxSlope) else null
        val blocked = clusters.mapNotNull { (kind, group) ->
            // Distinct sample rays are required. Use a near supported depth, not one minimum spike.
            val sorted = group.map { it.forward }.sorted()
            if (sorted.size < 2) null else TerrainHazard(kind, direction, sorted[1])
        }.toMutableList().apply { slope?.let { add(TerrainHazard(TerrainKind.STEEP, direction, it)) } }
        val near = ground.count { it.forward < envelope.horizon * 0.60f }
        val far = ground.count { it.forward >= envelope.horizon * 0.60f }
        val observed = floorKnown && ground.size >= 7 && near >= 2 && far >= 2 &&
            ground.any { it.lateral < -half * 0.45f } && ground.any { it.lateral > half * 0.45f } &&
            ground.any { abs(it.lateral) < half * 0.25f }
        return CorridorAssessment(direction, blocked, observed)
    }

    private fun steepSurface(points: List<GroundPoint>, limit: Float): Float? {
        val floorCandidates = points.filter { it.imageY > 0.52f && it.height in -0.23f..0.32f }
        val near = floorCandidates.filter { it.forward in 0.35f..0.95f }
        val far = floorCandidates.filter { it.forward > 1.10f }
        if (near.size < 3 || far.size < 3) return null
        fun median(values: List<Float>) = values.sorted()[values.size / 2]
        val nearHeight = median(near.map { it.height })
        val farHeight = median(far.map { it.height })
        val length = median(far.map { it.forward }) - median(near.map { it.forward })
        if (length < 0.45f || abs(farHeight - nearHeight) < 0.09f) return null
        val grade = abs(farHeight - nearHeight) / length
        return median(near.map { it.forward }).takeIf { grade > limit + 0.025f }
    }

    private fun hazardEvent(hazard: TerrainHazard, envelope: MobilityEnvelope): FeedbackEvent {
        val drop = hazard.kind == TerrainKind.DROP
        val urgent = drop || hazard.distance <= envelope.stopRange
        val band = (kotlin.math.round(hazard.distance * 2f) / 2f).coerceAtLeast(0.5f)
        val range = if (band == 1f) "1 metre" else "${if (band % 1f == 0f) band.toInt() else band} metres"
        val message = if (urgent) "STOP, ${hazard.kind.wording} ${hazard.direction.spoken}"
            else "${hazard.kind.wording.replaceFirstChar { it.uppercase() }}, ${hazard.direction.spoken}, $range"
        val baseRisk = when {
            drop -> 200f
            urgent -> 90f
            else -> 4f
        }
        return FeedbackEvent("terrain-${hazard.kind}-${hazard.direction}", if (urgent) Priority.DANGER else Priority.WARNING,
            message, baseRisk + 1f / hazard.distance.coerceAtLeast(0.2f),
            if (urgent) Haptic.STOP else Haptic.NEAR, hazard.direction.pan)
    }
}

internal val Direction.pan: Float get() = when (this) {
    Direction.LEFT -> -1f
    Direction.AHEAD -> 0f
    Direction.RIGHT -> 1f
}
