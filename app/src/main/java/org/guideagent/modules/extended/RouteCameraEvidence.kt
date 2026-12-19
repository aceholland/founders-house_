package org.guideagent.modules.extended

import org.guideagent.modules.guide.SceneSnapshot
import org.guideagent.modules.guide.SceneSource

/** Keep the observed object description only. The traveler supplies and confirms the accessibility label. */
internal fun routeEvidence(snapshot: SceneSnapshot): RouteReportEvidence = RouteReportEvidence(
    source = if (snapshot.source == SceneSource.GUIDE) RouteEvidenceSource.GUIDE else RouteEvidenceSource.CAMERA,
    capturedAtMillis = snapshot.capturedAtMillis,
    summary = snapshot.description().take(600)
)
