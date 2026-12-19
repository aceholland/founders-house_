package org.guideagent.modules.extended

import java.util.PriorityQueue
import kotlin.math.abs

internal enum class RouteProfile(
    val title: String,
    private val uphill: Double,
    private val downhill: Double,
    private val allowSteps: Boolean,
    private val allowRaisedCurbs: Boolean,
    val gradePenalty: Double
) {
    MANUAL_WHEELCHAIR("Manual wheelchair", 0.06, 0.06, false, false, 8.0),
    POWER_WHEELCHAIR("Power wheelchair", 0.08, 0.08, false, false, 5.0),
    SUPPORT_CANE("Support cane", 0.12, 0.10, true, true, 4.0),
    WALKER("Walker", 0.05, 0.05, false, false, 7.0);

    val wheelchair: Boolean get() = this == MANUAL_WHEELCHAIR || this == POWER_WHEELCHAIR

    // These are editable planning presets, independent of any device's rated limits.
    fun preferences() = RoutePreferences(this, uphill, downhill, allowSteps, allowRaisedCurbs, false)
}

internal data class RoutePreferences(
    val profile: RouteProfile,
    val maxUphill: Double,
    val maxDownhill: Double,
    val allowSteps: Boolean,
    val allowRaisedCurbs: Boolean,
    val allowUnknown: Boolean,
    val minimumWidthMeters: Double? = null
) {
    init {
        require(maxUphill.isFinite() && maxUphill in 0.0..1.0)
        require(maxDownhill.isFinite() && maxDownhill in 0.0..1.0)
        require(minimumWidthMeters == null || minimumWidthMeters.isFinite() && minimumWidthMeters in 0.1..10.0)
    }
}

internal enum class RouteCurb {
    NONE, UNKNOWN, LOWERED, FLUSH, ROLLED, RAISED;

    val raised: Boolean get() = this == ROLLED || this == RAISED
}

internal enum class RouteWheelchairAccess { UNKNOWN, YES, LIMITED, NO }

internal data class RouteNode(
    val id: String,
    val name: String? = null,
    val curb: RouteCurb = RouteCurb.NONE,
    val location: String? = null,
    val coordinate: RouteCoordinate? = null,
    val widthMeters: Double? = null,
    val wheelchairAccess: RouteWheelchairAccess = RouteWheelchairAccess.UNKNOWN
) {
    init { require(widthMeters == null || widthMeters.isFinite() && widthMeters > 0) }
    val title: String get() = name ?: id
    val choice: String get() = when {
        name != null -> "$name ($id)"
        location != null -> "$id ($location)"
        else -> id
    }
}

internal enum class RouteKind(val title: String) {
    SIDEWALK("Sidewalk"), FOOTWAY("Footway"), CROSSING("Crossing"),
    STEPS("Steps"), PEDESTRIAN("Pedestrian path"), SHARED_ROAD("Shared road")
}

internal enum class RouteDirection { BOTH, FORWARD, REVERSE }

internal data class RouteEdge(
    val id: String,
    val from: String,
    val to: String,
    val lengthMeters: Double,
    val incline: Double?, // Signed rise/run in the from-to direction.
    val kind: RouteKind = RouteKind.SIDEWALK,
    val name: String? = null,
    val surface: String? = null,
    val direction: RouteDirection = RouteDirection.BOTH,
    val geometry: List<RouteCoordinate> = emptyList(),
    val widthMeters: Double? = null,
    val wheelchairAccess: RouteWheelchairAccess = RouteWheelchairAccess.UNKNOWN
) {
    init {
        require(id.isNotBlank() && from.isNotBlank() && to.isNotBlank())
        require(lengthMeters.isFinite() && lengthMeters > 0)
        require(incline == null || incline.isFinite())
        require(widthMeters == null || widthMeters.isFinite() && widthMeters > 0)
    }

    val title: String get() = name ?: kind.title
}

internal class RouteGraph(
    val id: String,
    val title: String,
    val example: Boolean,
    nodeList: List<RouteNode>,
    val edges: List<RouteEdge>,
    val ignoredFeatures: Int = 0,
    val dataTimestamp: String? = null
) {
    val nodes = nodeList.associateBy { it.id }
    private val edgesById = edges.associateBy { it.id }

    init {
        require(nodeList.isNotEmpty() && edges.isNotEmpty()) { "A pedestrian graph with connected segments is needed." }
        require(nodes.size == nodeList.size && nodeList.all { it.id.isNotBlank() }) { "Duplicate or empty node IDs." }
        require(edgesById.size == edges.size) { "Duplicate segment IDs." }
        require(edges.all { it.from in this.nodes && it.to in this.nodes }) { "A segment refers to a missing node." }
    }

    fun findNode(query: String): RouteNode? {
        val value = query.trim()
        return nodes[value] ?: nodes.values.singleOrNull {
            it.choice.equals(value, ignoreCase = true) || it.name.equals(value, ignoreCase = true) ||
                it.id.equals(value, ignoreCase = true)
        }
    }

    fun edgeChoice(edge: RouteEdge): String = "${edge.id} · ${nodes.getValue(edge.from).title} to ${nodes.getValue(edge.to).title} · ${edge.title}"

    fun findEdge(query: String): RouteEdge? {
        val value = query.trim()
        return edgesById[value] ?: edges.singleOrNull { edgeChoice(it).equals(value, ignoreCase = true) }
    }

    fun mappedWidth(edge: RouteEdge): Double? = listOfNotNull(edge.widthMeters,
        nodes.getValue(edge.from).widthMeters, nodes.getValue(edge.to).widthMeters).minOrNull()
}

internal enum class RouteReportKind(val title: String) {
    BLOCKED("Obstacle or closed / missing path"),
    STEPS("Steps or stairs"),
    RAISED_CURB("Raised curb or missing ramp"),
    ROUGH_SURFACE("Rough surface"),
    STEEP_SLOPE("Steep slope, grade unmeasured"),
    NARROW_PATH("Narrow path or restricted clearance"),
    BUMP("Bump or uneven transition"),
    LEVEL_CHANGE("Kerb or abrupt level change"),
    OVERHEAD("Overhead obstruction"),
    OBSTRUCTION("Obstruction on the path")
}

internal enum class RouteEvidenceSource { CAMERA, GUIDE, CHAIR_MOTION }

internal fun List<RouteReport>.guideReport(edgeId: String, now: Long): RouteReport? =
    filter { it.edgeId == edgeId && it.activeAt(now) }.minWithOrNull(
        compareBy<RouteReport> { when (it.kind) {
            RouteReportKind.BLOCKED -> 0
            RouteReportKind.STEPS, RouteReportKind.RAISED_CURB, RouteReportKind.LEVEL_CHANGE -> 1
            RouteReportKind.STEEP_SLOPE, RouteReportKind.NARROW_PATH, RouteReportKind.OVERHEAD, RouteReportKind.OBSTRUCTION -> 2
            RouteReportKind.ROUGH_SURFACE, RouteReportKind.BUMP -> 3
        } }.thenByDescending { it.confirmedAt })

/** Derived observations only. Camera pixels and device locations never form part of this record. */
internal data class RouteReportEvidence(
    val source: RouteEvidenceSource,
    val capturedAtMillis: Long,
    val summary: String
)

internal data class RouteReport(
    val edgeId: String,
    val kind: RouteReportKind,
    val note: String,
    val confirmedAt: Long,
    val expiresAt: Long,
    val evidence: RouteReportEvidence? = null
) {
    init { require(expiresAt > confirmedAt) }

    fun activeAt(now: Long): Boolean = now >= confirmedAt && now < expiresAt
}

internal data class RouteStep(
    val edge: RouteEdge,
    val from: String,
    val to: String,
    val incline: Double?,
    val warnings: List<String>,
    val cost: Double,
    val mappedWidthMeters: Double? = null
) {
    val orientedGeometry: List<RouteCoordinate> get() =
        if (from == edge.from) edge.geometry else edge.geometry.asReversed()
}

internal data class RoutePlan(val steps: List<RouteStep>, val cost: Double) {
    val distanceMeters: Double get() = steps.sumOf { it.edge.lengthMeters }
    val warnings: List<String> get() = steps.flatMap { it.warnings }.distinct()
}

/** Finds the minimum-cost path with edge-specific mobility constraints and expiring local observations. */
internal object AccessibleRoutes {
    private data class QueueEntry(val node: String, val cost: Double)
    private val roughSurfaces = setOf("gravel", "grass", "unpaved", "dirt", "grass_paver", "cobblestone", "sand")

    fun find(
        graph: RouteGraph,
        start: String,
        destination: String,
        preferences: RoutePreferences,
        reports: List<RouteReport> = emptyList(),
        now: Long = System.currentTimeMillis()
    ): RoutePlan? {
        require(start in graph.nodes && destination in graph.nodes)
        if (start == destination) return RoutePlan(emptyList(), 0.0)

        val local = reports.filter { it.activeAt(now) }.groupBy { it.edgeId }
        val crossingNeighbors = mutableMapOf<String, MutableSet<String>>()
        val adjacentPaths = mutableSetOf<String>()
        for (edge in graph.edges) {
            if (edge.kind == RouteKind.CROSSING) {
                crossingNeighbors.getOrPut(edge.from) { mutableSetOf() }.add(edge.to)
                crossingNeighbors.getOrPut(edge.to) { mutableSetOf() }.add(edge.from)
            } else if (edge.kind != RouteKind.SHARED_ROAD) {
                adjacentPaths.add(edge.from)
                adjacentPaths.add(edge.to)
            }
        }
        // A bare node shared only by crossing segments can be a road-center junction.
        // A bare terminal crossing endpoint or one connecting to a footway lacks curb information.
        val crossingJunctions = crossingNeighbors.filter { (id, neighbors) ->
            neighbors.size > 1 && id !in adjacentPaths
        }.keys
        val adjacency = mutableMapOf<String, MutableList<RouteStep>>()
        for (edge in graph.edges) {
            val from = graph.nodes.getValue(edge.from)
            val to = graph.nodes.getValue(edge.to)
            val unknownCurb = from.curb == RouteCurb.UNKNOWN || to.curb == RouteCurb.UNKNOWN ||
                (edge.kind == RouteKind.CROSSING && ((from.curb == RouteCurb.NONE && from.id !in crossingJunctions) ||
                    (to.curb == RouteCurb.NONE && to.id !in crossingJunctions)))
            if (edge.direction != RouteDirection.REVERSE) {
                evaluate(edge, from, to, edge.incline, unknownCurb, preferences, local[edge.id].orEmpty())?.let { step ->
                    adjacency.getOrPut(from.id) { mutableListOf() }.add(step)
                }
            }
            if (edge.direction != RouteDirection.FORWARD) {
                evaluate(edge, to, from, edge.incline?.unaryMinus(), unknownCurb, preferences, local[edge.id].orEmpty())?.let { step ->
                    adjacency.getOrPut(to.id) { mutableListOf() }.add(step)
                }
            }
        }

        val best = mutableMapOf(start to 0.0)
        val previous = mutableMapOf<String, RouteStep>()
        val queue = PriorityQueue(compareBy<QueueEntry> { it.cost }.thenBy { it.node })
        queue.add(QueueEntry(start, 0.0))
        while (queue.isNotEmpty()) {
            val current = queue.remove()
            if (current.cost != best[current.node]) continue
            if (current.node == destination) break
            for (step in adjacency[current.node].orEmpty()) {
                val cost = current.cost + step.cost
                if (cost < (best[step.to] ?: Double.POSITIVE_INFINITY)) {
                    best[step.to] = cost
                    previous[step.to] = step
                    queue.add(QueueEntry(step.to, cost))
                }
            }
        }
        val finalCost = best[destination] ?: return null
        val steps = mutableListOf<RouteStep>()
        var current = destination
        while (current != start) {
            val step = previous.getValue(current)
            steps.add(step)
            current = step.from
        }
        return RoutePlan(steps.asReversed(), finalCost)
    }

    private fun evaluate(
        edge: RouteEdge,
        from: RouteNode,
        to: RouteNode,
        incline: Double?,
        unknownCurb: Boolean,
        preferences: RoutePreferences,
        reports: List<RouteReport>
    ): RouteStep? {
        val kinds = reports.map { it.kind }.toSet()
        if (RouteReportKind.BLOCKED in kinds) return null
        val wheelchairDenied = edge.wheelchairAccess == RouteWheelchairAccess.NO ||
            from.wheelchairAccess == RouteWheelchairAccess.NO || to.wheelchairAccess == RouteWheelchairAccess.NO
        if (preferences.profile.wheelchair && wheelchairDenied) return null
        val hasSteps = edge.kind == RouteKind.STEPS || RouteReportKind.STEPS in kinds
        if (hasSteps && !preferences.allowSteps) return null
        val raisedCurb = from.curb.raised || to.curb.raised || RouteReportKind.RAISED_CURB in kinds || RouteReportKind.LEVEL_CHANGE in kinds
        if (raisedCurb && !preferences.allowRaisedCurbs) return null
        if (incline != null && (incline > preferences.maxUphill || -incline > preferences.maxDownhill)) return null

        val mappedWidth = listOfNotNull(edge.widthMeters, from.widthMeters, to.widthMeters).minOrNull()
        val narrowReport = RouteReportKind.NARROW_PATH in kinds
        val requiredWidth = preferences.minimumWidthMeters
        if (requiredWidth != null && mappedWidth != null && mappedWidth < requiredWidth) return null
        val unknownWidth = requiredWidth != null && (edge.widthMeters == null || narrowReport)
        val unknownSlope = incline == null || RouteReportKind.STEEP_SLOPE in kinds
        if ((unknownSlope || unknownCurb || unknownWidth) && !preferences.allowUnknown) return null

        val rough = edge.surface in roughSurfaces ||
            RouteReportKind.ROUGH_SURFACE in kinds || RouteReportKind.BUMP in kinds
        val limitedWheelchair = edge.wheelchairAccess == RouteWheelchairAccess.LIMITED ||
            from.wheelchairAccess == RouteWheelchairAccess.LIMITED || to.wheelchairAccess == RouteWheelchairAccess.LIMITED
        val warnings = buildList {
            if (hasSteps) add("Steps")
            if (raisedCurb) add("Raised or rolled curb")
            if (unknownSlope) add("Slope unmeasured or disputed")
            if (unknownCurb) add("Curb or ramp details unknown")
            if (unknownWidth) add("Clear path width unknown or disputed")
            if (narrowReport) add("Restricted clearance reported")
            if (limitedWheelchair) add("Map indicates limited wheelchair access")
            if (rough) add("Rough surface")
            if (edge.kind == RouteKind.SHARED_ROAD) add("Shared vehicle road")
            reports.forEach { add("Local report: ${it.kind.title}${if (it.note.isBlank()) "" else " (${it.note})"}") }
        }
        var cost = edge.lengthMeters * (1 + abs(incline ?: 0.0) * preferences.profile.gradePenalty)
        if (hasSteps) cost += 25
        if (raisedCurb) cost += 20
        if (unknownSlope) cost += edge.lengthMeters
        if (unknownCurb) cost += 30
        if (unknownWidth || narrowReport) cost += edge.lengthMeters
        if (limitedWheelchair && preferences.profile.wheelchair) cost += edge.lengthMeters * 0.5
        if (rough) cost += edge.lengthMeters * 0.75
        if (RouteReportKind.OBSTRUCTION in kinds || RouteReportKind.OVERHEAD in kinds) cost += edge.lengthMeters
        if (edge.kind == RouteKind.SHARED_ROAD) cost += edge.lengthMeters * 2
        return RouteStep(edge, from.id, to.id, incline, warnings, cost, mappedWidth)
    }
}

/** Fictional geometry-free example. These places and segments do not correspond to real locations. */
internal fun syntheticRouteGraph(): RouteGraph = RouteGraph(
    id = "example-v1",
    title = "Synthetic example — fictional places",
    example = true,
    nodeList = listOf(
        RouteNode("library", "Library"),
        RouteNode("steps-plaza", "Steps plaza"),
        RouteNode("hill", "Hill corner"),
        RouteNode("raised-curb", "Raised curb", RouteCurb.RAISED),
        RouteNode("garden", "Garden walkway"),
        RouteNode("ramp", "Curb ramp", RouteCurb.LOWERED),
        RouteNode("museum", "Museum", RouteCurb.FLUSH)
    ),
    edges = listOf(
        RouteEdge("stairs", "library", "steps-plaza", 27.0, 0.10, RouteKind.STEPS, "Stair shortcut", widthMeters = 0.9),
        RouteEdge("plaza", "steps-plaza", "museum", 30.0, 0.02, widthMeters = 1.0),
        RouteEdge("steep-path", "library", "hill", 45.0, 0.14, widthMeters = 0.8),
        RouteEdge("hill-return", "hill", "museum", 46.0, -0.07, widthMeters = 1.1),
        RouteEdge("curb-path", "library", "raised-curb", 40.0, 0.02, widthMeters = 1.0),
        RouteEdge("raised-crossing", "raised-curb", "museum", 40.0, 0.01, RouteKind.CROSSING, widthMeters = 1.1),
        RouteEdge("garden-path", "library", "garden", 80.0, 0.02, widthMeters = 1.5),
        RouteEdge("ramp-approach", "garden", "ramp", 35.0, 0.03, RouteKind.FOOTWAY, widthMeters = 1.2),
        RouteEdge("ramp-crossing", "ramp", "museum", 45.0, -0.015, RouteKind.CROSSING, widthMeters = 1.2)
    )
)
