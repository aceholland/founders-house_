package org.guideagent.modules.extended

import org.guideagent.modules.guide.TerrainHazard
import org.guideagent.modules.guide.TerrainKind

/** Keeps one reviewable candidate, associated with the GPS segment at observation time. */
internal data class GuideHazardDraft(val graphId: String, val edgeId: String, val kind: RouteReportKind,
                                     val evidence: RouteReportEvidence, val elapsedMillis: Long)

internal object GuideHazardDrafts {
    @Volatile private var last: GuideHazardDraft? = null
    fun remember(hazard: TerrainHazard, route: RouteGuideSnapshot?, elapsed: Long, wall: Long) {
        if (route == null || route.source != RouteContextSource.GPS_FIX ||
            elapsed - route.publishedElapsedMillis !in 0L..3_000L || route.gpsAccuracyMeters == null ||
            route.gpsAccuracyMeters !in 0.0..10.0) return
        val kind = when (hazard.kind) {
            TerrainKind.DROP, TerrainKind.RISE -> RouteReportKind.LEVEL_CHANGE
            TerrainKind.STEEP -> RouteReportKind.STEEP_SLOPE
            TerrainKind.OVERHEAD -> RouteReportKind.OVERHEAD
            TerrainKind.OBSTACLE -> RouteReportKind.OBSTRUCTION
        }
        val note = "Guide observed ${hazard.kind.wording}, ${hazard.direction.spoken}, while GPS matched this segment."
        last = GuideHazardDraft(route.graphId, route.segmentId, kind,
            RouteReportEvidence(RouteEvidenceSource.GUIDE, wall, note), elapsed)
    }
    fun recent(graph: String, now: Long) = last?.takeIf { it.graphId == graph && now-it.elapsedMillis in 0L..120_000L }
    fun clear() { last = null }
}
