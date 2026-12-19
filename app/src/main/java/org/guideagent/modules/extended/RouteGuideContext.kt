package org.guideagent.modules.extended

import android.os.SystemClock
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

internal enum class RouteContextSource { MANUAL_SELECTION, GPS_FIX }

internal data class RouteGuideHazard(
    val kind: RouteReportKind,
    val message: String,
    val expiresAtMillis: Long
) {
    companion object {
        fun fromReport(report: RouteReport, nowMillis: Long): RouteGuideHazard? {
            if (!report.activeAt(nowMillis)) return null
            val message = if (report.note.isBlank()) report.kind.title else "${report.kind.title}. ${report.note}"
            return RouteGuideHazard(report.kind, message, report.expiresAt)
        }
    }
}

/** Only advisory segment information. A manual selection has no relationship to a sensor-detected hazard. */
internal data class RouteGuideSnapshot(
    val graphId: String,
    val segmentId: String,
    val segmentName: String,
    val profile: RouteProfile,
    val minimumWidthMeters: Double?,
    val mappedWidthMeters: Double?,
    val reportedHazard: RouteGuideHazard?,
    val progressMeters: Double?,
    val remainingMeters: Double?,
    val source: RouteContextSource,
    val gpsAccuracyMeters: Double?,
    val publishedElapsedMillis: Long,
    val heading: String? = null,
    val nextSegmentName: String? = null,
    val nextTurn: RouteMappedTurn? = null,
    val maneuverKey: String? = null,
    val maneuverText: String? = null,
    val ownerToken: Long? = null,
    val upcomingHazard: Boolean = false,
    val upcomingExpiresAtMillis: Long? = null
)

/** In-memory route advisory for Guide. No location request, file read or image transfer occurs here. */
internal object RouteGuideContext {
    const val MANUAL_FRESHNESS_MILLIS = 10 * 60 * 1000L
    const val GPS_FRESHNESS_MILLIS = 10_000L
    private data class State(val manual: RouteGuideSnapshot?, val gps: RouteGuideSnapshot?)
    private val state = AtomicReference(State(null, null))
    private val ownerSequence = AtomicLong()

    fun newGpsOwner(): Long = ownerSequence.incrementAndGet()

    fun publish(value: RouteGuideSnapshot) {
        state.updateAndGet { current ->
            if (value.source == RouteContextSource.GPS_FIX) current.copy(gps = value)
            else current.copy(manual = value)
        }
    }

    fun snapshot(
        nowElapsedMillis: Long = SystemClock.elapsedRealtime(),
        nowMillis: Long = System.currentTimeMillis()
    ): RouteGuideSnapshot? {
        val fresh = state.updateAndGet { current ->
            val manual = freshSnapshot(current.manual, MANUAL_FRESHNESS_MILLIS, nowElapsedMillis, nowMillis)
            val gps = freshSnapshot(current.gps, GPS_FRESHNESS_MILLIS, nowElapsedMillis, nowMillis)
            if (manual === current.manual && gps === current.gps) current else State(manual, gps)
        }
        return fresh.gps ?: fresh.manual
    }

    private fun freshSnapshot(
        value: RouteGuideSnapshot?, limit: Long, elapsedMillis: Long, nowMillis: Long
    ): RouteGuideSnapshot? {
        if (value == null || elapsedMillis - value.publishedElapsedMillis !in 0L..limit) return null
        val current = value.reportedHazard?.takeIf { nowMillis < it.expiresAtMillis }
        if (value.upcomingExpiresAtMillis?.let { nowMillis >= it } == true) {
            return value.copy(reportedHazard = current, maneuverKey = null, maneuverText = null,
                upcomingHazard = false, upcomingExpiresAtMillis = null)
        }
        return if (current === value.reportedHazard) value else value.copy(reportedHazard = current)
    }

    fun clear() { state.set(State(null, null)) }

    fun clearGps(ownerToken: Long? = null) {
        state.updateAndGet { current ->
            if (current.gps != null && (ownerToken == null || current.gps.ownerToken == ownerToken)) current.copy(gps = null)
            else current
        }
    }

    fun clearForGraph(graphId: String) {
        state.updateAndGet { current ->
            State(current.manual?.takeUnless { it.graphId == graphId }, current.gps?.takeUnless { it.graphId == graphId })
        }
    }

    /** An explicitly started route may retain a manual pin only when that pin belongs to its path. */
    fun retainManualForRoute(graphId: String, segmentIds: Set<String>) {
        state.updateAndGet { current ->
            current.copy(manual = current.manual?.takeIf { it.graphId == graphId && it.segmentId in segmentIds })
        }
    }

    fun updateReport(graphId: String, edgeId: String, report: RouteReport?, nowMillis: Long) {
        val hazard = report?.let { RouteGuideHazard.fromReport(it, nowMillis) }
        fun updated(value: RouteGuideSnapshot?): RouteGuideSnapshot? {
            if (value == null || value.graphId != graphId || value.segmentId != edgeId) return value
            return value.copy(reportedHazard = hazard)
        }
        state.updateAndGet { current ->
            State(updated(current.manual), updated(current.gps))
        }
    }
}
