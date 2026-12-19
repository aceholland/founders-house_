package org.guideagent.modules.extended

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.util.concurrent.atomic.AtomicReference

internal data class GuideRouteUpdate(
    val snapshot: RouteGuideSnapshot?,
    val statusKey: String,
    val statusText: String
)

/** A selected, geometry-validated route. Only its path, preferences and applicable reports are retained. */
internal class GuideRouteSelection private constructor(
    private val graphId: String,
    private val plan: RoutePlan,
    val preferences: RoutePreferences,
    private val segmentIds: Set<String>,
    private val reports: List<RouteReport>,
    private val matcher: RouteProgressMatcher
) {
    private var approachStep: Int? = null
    private val hazardBeacon = HazardDistanceCallouts()

    fun prepareContext() { RouteGuideContext.retainManualForRoute(graphId, segmentIds) }

    fun update(fix: RouteGpsFix, elapsedMillis: Long, nowMillis: Long, ownerToken: Long): GuideRouteUpdate {
        val progress = matcher.update(fix, elapsedMillis)
        val match = progress.match ?: return GuideRouteUpdate(null, progress.state.name, when (progress.state) {
            RouteProgressState.INACCURATE -> "GPS accuracy is insufficient. Route progress is paused."
            RouteProgressState.STALE -> "GPS fix is stale. Route progress is paused."
            RouteProgressState.OFF_ROUTE -> "GPS suggests you are outside the mapped route. Stop and review your position."
            else -> "GPS route position is unclear. Progress is paused until a consistent fix returns."
        })
        if (!match.segmentConfident) return GuideRouteUpdate(null, "junction-${match.stepIndex}",
            "GPS estimates you are near a mapped junction. The current segment is uncertain. Check your surroundings.")

        val step = plan.steps[match.stepIndex]
        val next = plan.steps.getOrNull(match.stepIndex + 1)
        // Hysteresis keeps successive fixes near the approach boundary from repeatedly changing the cue.
        val approaching = next != null && (match.distanceToStepEndMeters <= 30.0 ||
            approachStep == match.stepIndex && match.distanceToStepEndMeters <= 42.0)
        approachStep = if (approaching) match.stepIndex else null
        val band = when {
            progress.state == RouteProgressState.NEAR_DESTINATION -> "destination"
            approaching -> "approach"
            else -> "segment"
        }
        val upcoming = next?.takeIf { approaching }?.let { reports.guideReport(it.edge.id, nowMillis) }
        val distanceHint = upcoming?.let { hazardBeacon.distance("${it.edgeId}/${it.kind}", match.distanceToStepEndMeters, match.accuracyMeters) }
        if (upcoming == null) hazardBeacon.reset()
        val key = "route-$graphId-${match.stepIndex}-$band-${upcoming?.kind?.name.orEmpty()}"
        val text = when (band) {
            "destination" -> "GPS estimates you are near the mapped destination. Confirm the destination in your surroundings."
            "approach" -> if (upcoming != null) {
                "Reported ${upcoming.kind.title.lowercase()} on ${next!!.edge.title}. Its mapped segment starts about $distanceHint meters ahead. Check your surroundings."
            } else "Upcoming map cue. ${match.nextTurn?.title ?: "Mapped path approaches the next segment"}. " +
                "Next mapped segment ${next!!.edge.title}. Check your surroundings before changing direction."
            else -> "GPS estimates the current mapped segment is ${step.edge.title}. Check your surroundings."
        }
        val report = reports.guideReport(step.edge.id, nowMillis)?.let { RouteGuideHazard.fromReport(it, nowMillis) }
        val snapshot = RouteGuideSnapshot(graphId, step.edge.id, step.edge.title, preferences.profile,
            preferences.minimumWidthMeters, step.mappedWidthMeters, report, match.progressMeters, match.remainingMeters,
            RouteContextSource.GPS_FIX, match.accuracyMeters, match.fixElapsedMillis, heading = bearingName(match.bearingDegrees),
            nextSegmentName = next?.edge?.title, nextTurn = match.nextTurn, maneuverKey = key, maneuverText = text,
            ownerToken = ownerToken, upcomingHazard = upcoming != null, upcomingExpiresAtMillis = upcoming?.expiresAt)
        return GuideRouteUpdate(snapshot, key, text)
    }

    companion object {
        fun create(graph: RouteGraph, plan: RoutePlan, preferences: RoutePreferences, reports: List<RouteReport>): GuideRouteSelection? {
            if (graph.example || plan.steps.isEmpty()) return null
            if (plan.steps.any { step ->
                    graph.findEdge(step.edge.id) != step.edge || step.from !in graph.nodes || step.to !in graph.nodes
                }) return null
            val matcher = RouteProgressMatcher.create(graph, plan) ?: return null
            val pathEdges = plan.steps.map { it.edge.id }.toSet()
            val applicableReports = reports.filter { it.edgeId in pathEdges }
            return GuideRouteSelection(graph.id, plan, preferences, pathEdges, applicableReports, matcher)
        }
    }
}

/* Adapted from microsoft/soundscape BeaconUpdateFilter.swift, copyright Microsoft Corporation (MIT).
 * Use along-route progress with an accuracy floor. Reversing or wobbling around a threshold
 * cannot repeat the same range of warnings while this approach remains active.
 */
internal class HazardDistanceCallouts {
    private var target: String? = null
    private var lastRange = 0.0

    fun distance(key: String, remaining: Double, accuracy: Double): Int {
        val step = maxOf(accuracy * 2, 5.0 + remaining.coerceIn(0.0, 40.0) * 0.25)
        if (target != key || lastRange - remaining >= step) {
            target = key
            lastRange = remaining
        }
        return (kotlin.math.round(lastRange / 5) * 5).toInt().coerceAtLeast(5)
    }

    fun reset() { target = null }
}

/** A one-use in-memory offer with a monotonic deadline. No position or journey history is recorded. */
internal class GuideRouteHandoffSlot {
    private data class Pending(val selection: GuideRouteSelection, val elapsedMillis: Long)
    private val pending = AtomicReference<Pending?>()

    fun offer(selection: GuideRouteSelection, elapsedMillis: Long) {
        pending.set(Pending(selection, elapsedMillis))
    }

    fun consume(elapsedMillis: Long): GuideRouteSelection? = pending.getAndSet(null)
        ?.takeIf { elapsedMillis - it.elapsedMillis in 0L..FRESHNESS_MILLIS }?.selection

    fun expire(elapsedMillis: Long): Boolean {
        val previous = pending.getAndUpdate { current ->
            current?.takeIf { elapsedMillis - it.elapsedMillis in 0L..FRESHNESS_MILLIS }
        }
        return previous != null && elapsedMillis - previous.elapsedMillis !in 0L..FRESHNESS_MILLIS
    }

    fun cancel() { pending.set(null) }

    companion object { const val FRESHNESS_MILLIS = 120_000L }
}

/** Explicit transfer from the imported Route tool to the foreground camera Guide. */
internal object GuideRouteHandoff {
    private val slot = GuideRouteHandoffSlot()
    private val main by lazy { Handler(Looper.getMainLooper()) }
    private var expiredOffer = false
    private val expiration = Runnable { if (slot.expire(SystemClock.elapsedRealtime())) expiredOffer = true }

    fun offer(graph: RouteGraph, plan: RoutePlan, preferences: RoutePreferences, reports: List<RouteReport>): Boolean {
        val selected = GuideRouteSelection.create(graph, plan, preferences, reports) ?: run {
            cancelPending()
            return false
        }
        expiredOffer = false
        slot.offer(selected, SystemClock.elapsedRealtime())
        main.removeCallbacks(expiration)
        main.postDelayed(expiration, GuideRouteHandoffSlot.FRESHNESS_MILLIS + 1)
        return true
    }

    fun consume(): GuideRouteSelection? {
        main.removeCallbacks(expiration)
        val now = SystemClock.elapsedRealtime()
        if (slot.expire(now)) expiredOffer = true
        return slot.consume(now)
    }

    fun takeExpiredNotice(): Boolean = expiredOffer.also { expiredOffer = false }

    fun cancelPending() {
        slot.cancel()
        expiredOffer = false
        main.removeCallbacks(expiration)
    }
}

/** Main-thread owner of the GPS subscription during the foreground Guide camera session. */
internal class GuideRouteNavigator(context: Context, private val onStatus: (String) -> Unit = {}) {
    private val ownerToken = RouteGuideContext.newGpsOwner()
    private val gps = ForegroundRouteGps(context.applicationContext, ::onFix, ::onSignal)
    private var active: GuideRouteSelection? = null
    @Volatile var selectedPreferences: RoutePreferences? = null
        private set
    private var startedElapsedMillis = 0L
    private var lastStatusKey: String? = null
    val running: Boolean get() = gps.running

    fun startPending(): Boolean {
        val selection = GuideRouteHandoff.consume() ?: run {
            if (GuideRouteHandoff.takeExpiredNotice()) showStatus("expired",
                "Route selection expired before Guide started. Open the route planner to start Guide with the route again.")
            return false
        }
        stop()
        selection.prepareContext()
        active = selection
        selectedPreferences = selection.preferences
        startedElapsedMillis = SystemClock.elapsedRealtime()
        if (gps.start()) return true
        active = null
        RouteGuideContext.clearGps(ownerToken)
        return false
    }

    fun stop() {
        gps.stop()
        RouteGuideContext.clearGps(ownerToken)
        active = null
        selectedPreferences = null
        lastStatusKey = null
    }

    private fun onFix(fix: RouteGpsFix) {
        val selection = active ?: return
        if (fix.elapsedMillis < startedElapsedMillis) return
        val update = selection.update(fix, SystemClock.elapsedRealtime(), System.currentTimeMillis(), ownerToken)
        if (update.snapshot == null) RouteGuideContext.clearGps(ownerToken)
        else RouteGuideContext.publish(update.snapshot)
        showStatus(update.statusKey, update.statusText)
    }

    private fun onSignal(signal: RouteGpsSignal) {
        if (active == null) return
        RouteGuideContext.clearGps(ownerToken)
        showStatus(signal.name, when (signal) {
            RouteGpsSignal.WAITING -> "Waiting for a fresh and sufficiently accurate GPS fix for the mapped route."
            RouteGpsSignal.STALE -> "GPS fix is stale. Route progress is paused."
            RouteGpsSignal.PROVIDER_UNAVAILABLE -> "The device GPS provider is unavailable or turned off."
            RouteGpsSignal.PERMISSION_UNAVAILABLE -> "Precise location permission is needed for GPS route progress."
            RouteGpsSignal.INVALID_FIX -> "GPS supplied an invalid or simulated position. Route progress is paused."
        })
        if (!gps.running) active = null
    }

    private fun showStatus(key: String, text: String) {
        if (lastStatusKey == key) return
        lastStatusKey = key
        onStatus(text)
    }
}
