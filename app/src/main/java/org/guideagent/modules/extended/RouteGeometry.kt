package org.guideagent.modules.extended

import kotlin.math.abs
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

private const val EARTH_RADIUS_METERS = 6_371_000.0

internal data class RouteCoordinate(val latitude: Double, val longitude: Double) {
    init {
        require(latitude.isFinite() && latitude in -90.0..90.0)
        require(longitude.isFinite() && longitude in -180.0..180.0)
    }

    fun distanceTo(other: RouteCoordinate): Double {
        val latDelta = Math.toRadians(other.latitude - latitude)
        val lonDelta = Math.toRadians(longitudeDelta(other.longitude, longitude))
        val a = sin(latDelta / 2).let { it * it } + cos(Math.toRadians(latitude)) *
            cos(Math.toRadians(other.latitude)) * sin(lonDelta / 2).let { it * it }
        return 2 * EARTH_RADIUS_METERS * asin(sqrt(a.coerceIn(0.0, 1.0)))
    }

    fun bearingTo(other: RouteCoordinate): Double {
        val first = Math.toRadians(latitude)
        val second = Math.toRadians(other.latitude)
        val longitude = Math.toRadians(longitudeDelta(other.longitude, this.longitude))
        val y = sin(longitude) * cos(second)
        val x = cos(first) * sin(second) - sin(first) * cos(second) * cos(longitude)
        return (Math.toDegrees(atan2(y, x)) + 360) % 360
    }

    /** Local offsets are appropriate for projecting a GPS fix onto a short pedestrian segment. */
    fun offsetFrom(origin: RouteCoordinate): Pair<Double, Double> {
        val longitude = Math.toRadians(longitudeDelta(longitude, origin.longitude))
        val latitude = Math.toRadians(latitude - origin.latitude)
        return Pair(EARTH_RADIUS_METERS * longitude * cos(Math.toRadians(origin.latitude)),
            EARTH_RADIUS_METERS * latitude)
    }
}

private fun longitudeDelta(to: Double, from: Double): Double = (to - from + 540) % 360 - 180

internal data class RouteGpsFix(
    val coordinate: RouteCoordinate,
    val accuracyMeters: Double,
    val elapsedMillis: Long
)

internal enum class RouteProgressState { TRACKING, NEAR_DESTINATION, INACCURATE, STALE, OFF_ROUTE, UNCERTAIN }

internal enum class RouteMappedTurn(val title: String) {
    LEFT("Mapped path bends left"), RIGHT("Mapped path bends right"), CONTINUE("Mapped path continues ahead"),
    REVERSE("Mapped path reverses direction")
}

internal data class RouteProgressMatch(
    val stepIndex: Int,
    val progressMeters: Double,
    val totalMeters: Double,
    val distanceToRouteMeters: Double,
    val accuracyMeters: Double,
    val fixElapsedMillis: Long,
    val distanceToStepEndMeters: Double,
    val bearingDegrees: Double,
    val nextTurn: RouteMappedTurn?,
    val segmentConfident: Boolean
) {
    val remainingMeters: Double get() = (totalMeters - progressMeters).coerceAtLeast(0.0)
}

internal data class RouteProgressUpdate(val state: RouteProgressState, val match: RouteProgressMatch? = null)

/** Projects a sufficiently accurate GPS fix onto the chosen, direction-oriented route geometry. */
internal class RouteProgressMatcher private constructor(
    private val pieces: List<Piece>,
    private val stepEnds: List<Double>,
    private val turns: List<RouteMappedTurn?>,
    private val destination: RouteCoordinate
) {
    private data class Piece(
        val stepIndex: Int,
        val first: RouteCoordinate,
        val last: RouteCoordinate,
        val startMeters: Double,
        val lengthMeters: Double,
        val bearingDegrees: Double
    )

    private data class Candidate(val piece: Piece, val progressMeters: Double, val distanceMeters: Double)

    val totalMeters: Double = stepEnds.last()
    private var previous: RouteProgressMatch? = null
    private var nearFixes = 0

    fun update(fix: RouteGpsFix, nowElapsedMillis: Long): RouteProgressUpdate {
        val age = nowElapsedMillis - fix.elapsedMillis
        if (age !in 0L..MAX_FIX_AGE_MILLIS || previous?.let { fix.elapsedMillis <= it.fixElapsedMillis } == true) {
            return uncertain(RouteProgressState.STALE)
        }
        if (!fix.accuracyMeters.isFinite() || fix.accuracyMeters <= 0 || fix.accuracyMeters > MAX_ACCURACY_METERS) {
            return uncertain(RouteProgressState.INACCURATE)
        }

        val plausibleDistance = maxOf(8.0, fix.accuracyMeters + 4.0)
        val offRouteDistance = maxOf(18.0, 1.5 * fix.accuracyMeters + 5.0)
        val last = previous
        val possibleProgressChange = last?.let {
            val seconds = (fix.elapsedMillis - it.fixElapsedMillis) / 1000.0
            maxOf(12.0, 3.0 * seconds + fix.accuracyMeters + it.accuracyMeters)
        } ?: Double.POSITIVE_INFINITY
        var nearestDistance = Double.POSITIVE_INFINITY
        val plausible = mutableListOf<Candidate>()
        for (piece in pieces) {
            val candidate = project(piece, fix.coordinate)
            nearestDistance = minOf(nearestDistance, candidate.distanceMeters)
            if (candidate.distanceMeters <= plausibleDistance && (last == null ||
                abs(candidate.progressMeters - last.progressMeters) <= possibleProgressChange)) {
                plausible.add(candidate)
            }
        }
        if (nearestDistance > offRouteDistance) return uncertain(RouteProgressState.OFF_ROUTE)
        if (nearestDistance > plausibleDistance) return uncertain(RouteProgressState.UNCERTAIN)
        val best = plausible.minByOrNull { it.distanceMeters } ?: return uncertain(RouteProgressState.UNCERTAIN)
        if (best.distanceMeters - nearestDistance > maxOf(3.0, fix.accuracyMeters * 0.5)) {
            return uncertain(RouteProgressState.UNCERTAIN)
        }

        // Nearby parts of a route can overlap or run in parallel. Do not jump between distant route positions.
        val ambiguous = plausible.any { other ->
            abs(other.progressMeters - best.progressMeters) > maxOf(20.0, fix.accuracyMeters * 2) &&
                other.distanceMeters <= best.distanceMeters + maxOf(3.0, fix.accuracyMeters * 0.6)
        }
        if (ambiguous) return uncertain(RouteProgressState.UNCERTAIN)

        val progress = best.progressMeters.coerceIn(0.0, totalMeters)
        val index = best.piece.stepIndex
        val fromBoundary = progress - (stepEnds.getOrNull(index - 1) ?: 0.0)
        val toBoundary = (stepEnds[index] - progress).coerceAtLeast(0.0)
        val segmentConfident = (index == 0 || fromBoundary > fix.accuracyMeters) &&
            (index == stepEnds.lastIndex || toBoundary > fix.accuracyMeters)
        val match = RouteProgressMatch(index, progress, totalMeters, best.distanceMeters, fix.accuracyMeters,
            fix.elapsedMillis, toBoundary, best.piece.bearingDegrees, turns[index], segmentConfident)
        previous = match

        val nearEnd = match.remainingMeters <= 10.0 && fix.accuracyMeters <= 10.0 &&
            fix.coordinate.distanceTo(destination) <= maxOf(8.0, fix.accuracyMeters)
        nearFixes = if (nearEnd) nearFixes + 1 else 0
        return RouteProgressUpdate(if (nearFixes >= 2) RouteProgressState.NEAR_DESTINATION else
            RouteProgressState.TRACKING, match)
    }

    private fun uncertain(state: RouteProgressState): RouteProgressUpdate {
        nearFixes = 0
        return RouteProgressUpdate(state)
    }

    private fun project(piece: Piece, coordinate: RouteCoordinate): Candidate {
        val (ax, ay) = piece.first.offsetFrom(coordinate)
        val (bx, by) = piece.last.offsetFrom(coordinate)
        val dx = bx - ax
        val dy = by - ay
        val square = dx * dx + dy * dy
        val fraction = if (square > 0) (-(ax * dx + ay * dy) / square).coerceIn(0.0, 1.0) else 0.0
        return Candidate(piece, piece.startMeters + fraction * piece.lengthMeters,
            hypot(ax + fraction * dx, ay + fraction * dy))
    }

    companion object {
        const val MAX_FIX_AGE_MILLIS = 10_000L
        const val MAX_ACCURACY_METERS = 15.0

        fun create(graph: RouteGraph, plan: RoutePlan): RouteProgressMatcher? {
            if (graph.example || plan.steps.isEmpty()) return null
            val pieces = mutableListOf<Piece>()
            val ends = mutableListOf<Double>()
            val firstBearings = mutableListOf<Double>()
            val lastBearings = mutableListOf<Double>()
            var distance = 0.0
            var previousEndpoint: RouteCoordinate? = null
            for ((index, step) in plan.steps.withIndex()) {
                val points = step.orientedGeometry
                val from = graph.nodes.getValue(step.from).coordinate ?: return null
                val to = graph.nodes.getValue(step.to).coordinate ?: return null
                if (points.size < 2 || points.first().distanceTo(from) > 8.0 || points.last().distanceTo(to) > 8.0) return null
                if (previousEndpoint?.distanceTo(points.first())?.let { it > 8.0 } == true) return null
                previousEndpoint = points.last()
                val stepPieces = mutableListOf<Piece>()
                for ((first, last) in points.zipWithNext()) {
                    val length = first.distanceTo(last)
                    if (length < 0.05) continue
                    stepPieces.add(Piece(index, first, last, distance, length, first.bearingTo(last)))
                    distance += length
                }
                if (stepPieces.isEmpty()) return null
                pieces.addAll(stepPieces)
                ends.add(distance)
                firstBearings.add(stepPieces.first().bearingDegrees)
                lastBearings.add(stepPieces.last().bearingDegrees)
            }
            val turns = lastBearings.mapIndexed { index, bearing ->
                firstBearings.getOrNull(index + 1)?.let { next -> mappedTurn(bearing, next) }
            }
            val destination = graph.nodes.getValue(plan.steps.last().to).coordinate ?: return null
            return RouteProgressMatcher(pieces, ends, turns, destination)
        }

        private fun mappedTurn(from: Double, to: Double): RouteMappedTurn {
            val delta = longitudeDelta(to, from)
            val magnitude = abs(delta)
            return when {
                magnitude >= 150 -> RouteMappedTurn.REVERSE
                magnitude <= 30 -> RouteMappedTurn.CONTINUE
                delta > 0 -> RouteMappedTurn.RIGHT
                else -> RouteMappedTurn.LEFT
            }
        }
    }
}

internal fun bearingName(degrees: Double): String = listOf("north", "northeast", "east", "southeast",
    "south", "southwest", "west", "northwest")[(min(359.999, degrees.coerceAtLeast(0.0)) + 22.5).toInt() / 45 % 8]
