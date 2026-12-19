/*
 * MediaPipe ObjectDetector setup adapted from the Apache-2.0 Android sample.
 * Copyright 2026 The MediaPipe Authors.
 * Changes: ARCore alignment, bounded processing, depth and safety prioritization.
 */
package org.guideagent.modules.guide

import android.app.Activity
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.opengl.GLES11Ext
import android.opengl.GLES20
import android.opengl.GLSurfaceView
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Surface
import android.widget.FrameLayout
import com.google.ar.core.Config
import com.google.ar.core.Frame
import com.google.ar.core.Plane
import com.google.ar.core.Pose
import com.google.ar.core.Session
import com.google.ar.core.TrackingState
import com.google.ar.core.exceptions.NotYetAvailableException
import org.guideagent.core.AgentRuntime
import org.guideagent.core.CameraImage
import org.guideagent.core.FeedbackEvent
import org.guideagent.core.GuideAid
import org.guideagent.core.Haptic
import org.guideagent.core.Priority
import org.guideagent.modules.extended.GuideRouteHandoff
import org.guideagent.modules.extended.GuideRouteNavigator
import org.guideagent.modules.extended.RouteContextSource
import org.guideagent.modules.extended.RouteGuideContext
import org.guideagent.modules.extended.GuideHazardDrafts
import org.guideagent.modules.extended.RouteProfile
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.abs
import kotlin.math.sqrt

sealed interface GuideObjective {
    data class Heading(val direction: Direction) : GuideObjective
    data class Target(val label: String) : GuideObjective
}

class GuideModule(
    private val activity: Activity,
    private val runtime: AgentRuntime,
    private val surfaceContainer: FrameLayout,
    private val status: (String) -> Unit,
    private val onSample: () -> Unit = {},
    private val ended: () -> Unit = {}
) {
    private var session: Session? = null
    private var surface: GLSurfaceView? = null
    private var renderer: GuideRenderer? = null
    private var relativeCamera: RelativeGuideCamera? = null
    private val main = Handler(Looper.getMainLooper())
    private var lastObservationAt = 0L
    private val checkFrames = object : Runnable {
        override fun run() {
            if (renderer == null && relativeCamera == null) return
            val delay = lastObservationAt + 10_000L - SystemClock.elapsedRealtime()
            when {
                delay > 0 -> main.postDelayed(this, delay)
                renderer != null -> retryWithoutAr()
                else -> stopWithWarning("No camera frames. Close other camera apps, check camera access and restart Guide.")
            }
        }
    }
    private var nextSampleAt = 0L
    private var sensorStatus = ""
    private var routeStatus = ""
    private val routeNavigator = GuideRouteNavigator(activity) { message ->
        routeStatus = message
        showStatus(sensorStatus)
    }
    @Volatile private var generation = 0
    @Volatile private var objective: GuideObjective? = null
    @Volatile private var latestGuidance: Pair<Long, String>? = null

    private fun showStatus(message: String) {
        sensorStatus = message
        status(listOf(message, routeStatus).filter { it.isNotBlank() }.joinToString(" · "))
    }

    private fun publishObservation(events: List<FeedbackEvent>) {
        lastObservationAt = SystemClock.elapsedRealtime()
        runtime.feedback.replace("guide", events)
        val now = SystemClock.elapsedRealtime()
        if (now >= nextSampleAt) {
            nextSampleAt = now + 1_000L
            onSample()
        }
    }

    fun setObjective(value: GuideObjective?) {
        objective = value
    }

    fun viewStatus(): String = RecentGuideScene.recent(SystemClock.elapsedRealtime())?.viewStatus()
        ?: "Waiting for a fresh camera image."

    fun describeGuidance(): String {
        val latest = latestGuidance
        return if (latest != null && SystemClock.elapsedRealtime() - latest.first in 0L..1_500L) latest.second
        else "No recent navigation observation. Start Guide and wait for a usable frame."
    }

    fun start(): Boolean {
        val requested = objective
        stop()
        objective = requested
        RecentGuideScene.clear()
        GuideHazardDrafts.clear()
        val token = generation
        var created: Session? = null
        try {
            // Google Play Services for AR must be provisioned before airplane mode.
            // Never request a runtime installation or download.
            created = Session(activity)
            val hasMetricDepth = created.isDepthModeSupported(Config.DepthMode.AUTOMATIC)
            val config = created.config.apply {
                depthMode = if (hasMetricDepth) Config.DepthMode.AUTOMATIC else Config.DepthMode.DISABLED
                planeFindingMode = Config.PlaneFindingMode.HORIZONTAL
                lightEstimationMode = Config.LightEstimationMode.DISABLED
                updateMode = Config.UpdateMode.LATEST_CAMERA_IMAGE
            }
            created.configure(config)
            val cameraId = created.cameraConfig.cameraId
            val cameraManager = activity.getSystemService(CameraManager::class.java)
            val orientation = cameraManager.getCameraCharacteristics(cameraId)
                .get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90
            val newRenderer = GuideRenderer(created, orientation, token, hasMetricDepth)
            session = created
            renderer = newRenderer
            created.resume()
            val view = GLSurfaceView(activity).apply {
                setEGLContextClientVersion(2)
                setPreserveEGLContextOnPause(true)
                holder.setFixedSize(320, 480)
                setRenderer(newRenderer)
                renderMode = GLSurfaceView.RENDERMODE_CONTINUOUSLY
            }
            surface = view
            surfaceContainer.addView(view, FrameLayout.LayoutParams(1, 1))
            view.onResume()
            watchFrames()
            showStatus(if (hasMetricDepth) "Guide warming up. Hold the phone upright at your configured mount height."
                else "Guide warming up. Estimating depth from camera and tracking; check with your mobility aid.")
            routeNavigator.startPending()
            return true
        } catch (failure: Throwable) {
            if (failure !is Exception && failure !is LinkageError) throw failure
            if (session === created) stop() else runCatching { created?.close() }
            session = null
            objective = requested
            val started = startRelativeCamera()
            if (started) routeNavigator.startPending() else GuideRouteHandoff.cancelPending()
            return started
        }
    }

    fun stop() {
        generation++
        main.removeCallbacks(checkFrames)
        nextSampleAt = 0L
        routeNavigator.stop()
        routeStatus = ""
        relativeCamera?.close()
        relativeCamera = null
        releaseAr()
        objective = null
        latestGuidance = null
        runtime.feedback.clear("guide")
    }

    private fun releaseAr() {
        renderer?.cancelDepth()
        surface?.onPause()
        surface?.let { surfaceContainer.removeView(it) }
        surface = null
        renderer?.close()
        renderer = null
        runCatching { session?.pause() }
        runCatching { session?.close() }
        session = null
    }

    private fun watchFrames() {
        lastObservationAt = SystemClock.elapsedRealtime()
        main.removeCallbacks(checkFrames)
        main.postDelayed(checkFrames, 10_000L)
    }

    /** A working AR service can still fail to deliver frames. Keep any active route and objective. */
    private fun retryWithoutAr() {
        generation++
        main.removeCallbacks(checkFrames)
        releaseAr()
        latestGuidance = null
        RecentGuideScene.clear()
        runtime.feedback.replace("guide", listOf(FeedbackEvent("guide-retry", Priority.WARNING,
            "Camera interrupted. Retrying without distance. Use your mobility aid.", 1f, Haptic.NEAR)))
        if (!startRelativeCamera()) stopWithWarning("Guide camera unavailable. Check camera access and restart Guide.")
    }

    private fun stopWithWarning(message: String) {
        stop()
        showStatus(message)
        runtime.feedback.replace("guide", listOf(FeedbackEvent("guide-error", Priority.WARNING,
            "Guide stopped. Use your mobility aid. $message", 1f, Haptic.NEAR)))
        ended()
    }

    private fun startRelativeCamera(): Boolean {
        val token = generation
        return try {
            var lastReport = 0L
            var previousSource: String? = null
            showStatus("Guide using camera-only recognition. Metric distance and navigation clearance are unavailable.")
            relativeCamera = RelativeGuideCamera(activity, { detections, depth, latency, source ->
                if (token == generation) {
                    val now = SystemClock.elapsedRealtime()
                    val events = relativeObservations(detections, depth, System.currentTimeMillis(), now)
                    val updateStatus = previousSource != source || now - lastReport >= 2_000L
                    if (updateStatus) {
                        previousSource = source
                        lastReport = now
                    }
                    activity.runOnUiThread {
                        if (token == generation) {
                            publishObservation(events)
                            if (updateStatus) showStatus("Camera-only Guide · $latency ms · $source · distance unavailable")
                        }
                    }
                }
            }, { message ->
                activity.runOnUiThread { if (token == generation) showStatus(message) }
            }, { message ->
                activity.runOnUiThread {
                    if (token == generation) stopWithWarning(message)
                }
            }).also { it.start() }
            watchFrames()
            true
        } catch (_: Exception) {
            showStatus("Guide camera unavailable. Use your mobility aid.")
            runtime.feedback.replace("guide", listOf(FeedbackEvent("guide-unavailable", Priority.WARNING,
                "Guide unavailable. Use your mobility aid.", 1f, Haptic.NEAR)))
            false
        }
    }

    private fun relativeObservations(detections: List<GuideDetection>, depth: InverseDepthMap?,
                                     capturedAt: Long, now: Long): List<FeedbackEvent> {
        val observations = detections.map { SceneObservation(it.label, it.direction) }
        RecentGuideScene.publish(capturedAt, now, observations)
        val heading = (objective as? GuideObjective.Heading)?.direction
        val obstacle = relativeGuideEvent(detections, depth, heading)
        val target = targetEvent(observations)
        val unresolved = if (heading != null && obstacle == null) FeedbackEvent("heading-unknown-$heading",
            Priority.INFO, "Requested direction unresolved. Stop and check.", 0.2f, Haptic.NONE) else null
        val explanation = when {
            obstacle != null -> "${obstacle.message} Check with your mobility aid."
            target != null -> target.message
            unresolved != null -> unresolved.message
            objective is GuideObjective.Target -> "Requested target is not confirmed in the current view. Keep checking."
            else -> "Distance and corridor clearance are unavailable. Keep checking with your mobility aid."
        }
        latestGuidance = now to explanation
        return listOfNotNull(obstacle, target, routeEvent(), unresolved)
    }

    private fun targetEvent(observations: List<SceneObservation>): FeedbackEvent? {
        val target = objective as? GuideObjective.Target ?: return null
        val item = observations.filter { it.label.equals(target.label, ignoreCase = true) }
            .minByOrNull { it.metres ?: Float.POSITIVE_INFINITY } ?: return null
        val distance = item.metres?.let { ", about ${(kotlin.math.round(it * 2f) / 2f).coerceAtLeast(0.5f)} metres" }
            ?: ", distance unavailable"
        return FeedbackEvent("target-${item.label}-${item.direction}", Priority.INFO,
            "Found ${item.label}, ${item.direction.spoken}$distance. Check before moving.",
            0.4f, Haptic.ACTION, item.direction.pan)
    }

    private fun routeEvent(): FeedbackEvent? {
        val route = RouteGuideContext.snapshot() ?: return null
        val report = route.reportedHazard
        val tooNarrow = route.mappedWidthMeters != null && route.minimumWidthMeters != null &&
            route.mappedWidthMeters < route.minimumWidthMeters
        if (report != null || tooNarrow) {
            val detail = report?.message ?: "mapped width may be below your selected clearance"
            val segmentSource = if (route.source == RouteContextSource.GPS_FIX)
                "GPS-estimated" else "Manually selected"
            return FeedbackEvent("route-advisory-${route.segmentId}", Priority.INFO,
                "$segmentSource route segment, ${route.segmentName}. Reported condition: $detail. Verify on site.",
                0.35f, Haptic.DISTANT)
        }
        val key = route.maneuverKey ?: return null
        val message = route.maneuverText ?: return null
        return FeedbackEvent(key, Priority.INFO, message, 0.3f, if (route.upcomingHazard) Haptic.DISTANT else Haptic.NONE)
    }

    private inner class GuideRenderer(
        private val arSession: Session,
        private val rotation: Int,
        private val token: Int,
        private val hasMetricDepth: Boolean
    ) : GLSurfaceView.Renderer {
        private var detector: GuideObjectDetector? = null
        private val depthWorker = GuidelineDepthWorker(activity)
        private val risk = GuideRisk()
        private val closingTracker = ClosingObstacleTracker()
        private val geometry = GuideGeometry()
        private var lastFrame = 0L
        private var lastProcessed = 0L
        private var lastReport = SystemClock.elapsedRealtime()
        private var frames = 0
        private var floorPlane: Plane? = null
        private var floorHeight: Float? = null
        private var missingSince = 0L
        private var depthQuality = "Awaiting depth"
        private var previousPose: Pose? = null
        private var previousPoseAt = 0L
        private var speed = 0f
        private var failed = false

        override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
            val names = IntArray(1)
            GLES20.glGenTextures(1, names, 0)
            GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, names[0])
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
            try {
                arSession.setCameraTextureName(names[0])
                detector?.close()
                detector = GuideObjectDetector(activity)
            } catch (_: RuntimeException) {
                fail("Could not load the offline object detector")
            } catch (_: LinkageError) {
                fail("The offline object detector is unavailable on this device")
            }
        }

        override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
            if (failed) return
            try {
                arSession.setDisplayGeometry(Surface.ROTATION_0, width.coerceAtLeast(1), height.coerceAtLeast(1))
            } catch (_: RuntimeException) {
                failed = true
                post { retryWithoutAr() }
            }
        }

        override fun onDrawFrame(gl: GL10?) {
            if (failed) return
            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
            val start = SystemClock.elapsedRealtime()
            try {
                val frame = arSession.update()
                val interval = if (hasMetricDepth && missingSince == 0L) 80L else 250L
                if (frame.timestamp == lastFrame || start - lastProcessed < interval) return
                lastFrame = frame.timestamp
                lastProcessed = start
                val tracking = frame.camera.trackingState == TrackingState.TRACKING
                val activeDetector = detector ?: return
                frame.acquireCameraImage().use { camera ->
                    val capturedAt = System.currentTimeMillis()
                    val image = CameraImage.fromYuv(camera, rotation)
                    try {
                        val depthTask = if (!tracking || !hasMetricDepth || missingSince != 0L)
                            depthWorker.start(image.bitmap, start) else null
                        val detections = activeDetector.detect(image.bitmap)
                        if (tracking) {
                            updateSpeed(frame.camera.pose, start)
                            updateFloor(frame)
                        } else {
                            previousPose = null
                            floorPlane = null
                            floorHeight = null
                            speed = 0f
                        }
                        var processed = false
                        if (hasMetricDepth && tracking) {
                            try {
                                frame.acquireDepthImage16Bits().use { depth ->
                                    // Old depth cannot be projected as if it were the new camera frame.
                                    val currentDepth = depth.timestamp > 0L &&
                                        (depth.timestamp == frame.timestamp || depth.timestamp == camera.timestamp)
                                    if (currentDepth) processed = processMetric(frame, DepthSampler(frame, depth, image),
                                        detections, capturedAt, start, estimated = false)
                                }
                            } catch (_: NotYetAvailableException) { }
                        }
                        if (!processed) {
                            if (missingSince == 0L) missingSince = start
                            if (!tracking || !hasMetricDepth || start - missingSince >= 650L) {
                                val map = depthWorker.currentEstimate(depthTask, start)
                                val calibration = if (tracking) map?.let {
                                    runCatching { alignGuidelineDepth(frame, image, it) }.getOrNull()
                                } else null
                                if (map != null && calibration != null) processed = processMetric(frame,
                                    EstimatedDepthSampler(frame, image, map, calibration), detections,
                                    capturedAt, start, estimated = true)
                                if (!processed) processRelative(detections, map, capturedAt, start)
                            } else processRelative(detections, null, capturedAt, start)
                        }
                    } finally { image.bitmap.recycle() }
                }
                frames++
                val elapsed = SystemClock.elapsedRealtime() - lastReport
                if (elapsed >= 2_000L) {
                    val fps = frames * 1000 / elapsed
                    val latency = SystemClock.elapsedRealtime() - start
                    val floor = if (missingSince == 0L && floorHeight != null) "Floor observed" else "Clearance unresolved"
                    val aid = envelope().aid.title
                    post { showStatus("Guide · $fps processed fps · $latency ms · $depthQuality · $floor · $aid") }
                    lastReport = SystemClock.elapsedRealtime()
                    frames = 0
                }
            } catch (_: NotYetAvailableException) {
                unavailable(start)
            } catch (_: Exception) {
                failed = true
                post { retryWithoutAr() }
            } catch (_: LinkageError) {
                fail("Offline Guide inference is unavailable on this device")
            }
        }

        private fun updateFloor(frame: Frame) {
            val pose = frame.camera.pose
            val mountHeight = runtime.profile.guideMountCm / 100f
            val expectedY = pose.ty() - mountHeight
            fun isLocalFloor(plane: Plane): Boolean {
                if (plane.trackingState != TrackingState.TRACKING || plane.subsumedBy != null ||
                    plane.type != Plane.Type.HORIZONTAL_UPWARD_FACING ||
                    plane.extentX <= 0.45f || plane.extentZ <= 0.45f) return false
                val y = plane.centerPose.ty()
                return abs(expectedY - y) < 0.30f &&
                    plane.isPoseInPolygon(Pose.makeTranslation(pose.tx(), y, pose.tz()))
            }
            val current = floorPlane?.takeIf(::isLocalFloor) ?: arSession.getAllTrackables(Plane::class.java)
                .asSequence().filter(::isLocalFloor).minByOrNull { abs(expectedY - it.centerPose.ty()) }
            if (current != floorPlane) geometry.reset()
            floorPlane = current
            floorHeight = current?.centerPose?.ty()
        }

        private fun updateSpeed(pose: Pose, now: Long) {
            val previous = previousPose
            val seconds = (now - previousPoseAt) / 1000f
            if (previous != null && seconds in 0.035f..0.75f) {
                val dx = pose.tx() - previous.tx()
                val dz = pose.tz() - previous.tz()
                val observed = sqrt(dx * dx + dz * dz) / seconds
                if (observed.isFinite() && observed <= 3f) speed = speed * 0.70f + observed * 0.30f
                else speed = 0f
            } else speed = 0f
            previousPose = pose
            previousPoseAt = now
        }

        private fun envelope(): MobilityEnvelope {
            val profile = runtime.profile
            val route = RouteGuideContext.snapshot()
            // Retain the selected route's aid even while GPS is waiting or temporarily unavailable.
            val selected = routeNavigator.selectedPreferences
            val aid = when (selected?.profile ?: route?.profile) {
                RouteProfile.MANUAL_WHEELCHAIR -> GuideAid.MANUAL_WHEELCHAIR
                RouteProfile.POWER_WHEELCHAIR -> GuideAid.POWER_WHEELCHAIR
                RouteProfile.WALKER -> GuideAid.WALKER
                RouteProfile.SUPPORT_CANE -> GuideAid.SUPPORT_CANE
                null -> profile.guideAid
            }
            val routeWidth = (selected?.minimumWidthMeters ?: route?.minimumWidthMeters)?.toFloat()?.minus(0.30f) ?: 0f
            return MobilityEnvelope(aid, maxOf(profile.guideWidthCm / 100f, routeWidth), speed)
        }

        private fun processMetric(frame: Frame, sampler: MetricDepthSampler, detections: List<GuideDetection>,
                                  capturedAt: Long, now: Long, estimated: Boolean): Boolean {
            val envelope = envelope()
            val pose = frame.camera.pose
            val forward = pose.rotateVector(floatArrayOf(0f, 0f, -1f))
            val length = sqrt(forward[0] * forward[0] + forward[2] * forward[2])
            val fx = if (length > 0.30f) forward[0] / length else 0f
            val fz = if (length > 0.30f) forward[2] / length else 0f
            fun local(point: DepthPoint, row: Float): GroundPoint {
                val dx = point.world[0] - pose.tx()
                val dz = point.world[2] - pose.tz()
                return GroundPoint(-fz * dx + fx * dz, fx * dx + fz * dz,
                    point.world[1] - (floorHeight ?: pose.ty()), row)
            }
            val obstacles = mutableListOf<Obstacle>()
            val metricDetections = mutableListOf<Pair<GuideDetection, Float>>()
            val boxesWithoutRange = mutableListOf<GuideDetection>()
            val observations = detections.map { item ->
                val metres = sampler.objectDistance(item.left, item.top, item.right, item.bottom)
                if (metres != null) {
                    val centre = sampler.point(item.centreX, item.centreY)?.let { local(it, item.centreY) }
                    val inPath = if (centre != null && length > 0.30f)
                        abs(centre.lateral) <= envelope.clearanceWidth / 2f + 0.15f || item.inImagePath
                        else item.inImagePath
                    obstacles += Obstacle(item.label, item.direction, metres, inPath)
                    metricDetections += item to metres
                } else boxesWithoutRange += item
                // The scene memory uses direct ARCore depth or no distance. Neural estimates stay advisory.
                SceneObservation(item.label, item.direction, if (estimated) null else metres)
            }
            val groundPoints = mutableListOf<GroundPoint>()
            if (!estimated) for (xi in 0..10) {
                val x = 0.08f + xi * 0.084f
                val close = mutableListOf<Float>()
                for (yi in 0..10) {
                    val y = 0.10f + yi * 0.082f
                    val point = sampler.point(x, y) ?: continue
                    if (length > 0.30f) groundPoints += local(point, y)
                    if (floorHeight == null && yi in 1..4 && point.metres in 0.2f..1.15f && xi in 3..7) {
                        close += point.metres
                    }
                }
                supportedObstruction(x, close, obstacles, envelope.stopRange)?.let { obstacles += it }
            }
            if (sampler.validPoints < 3) return false
            if (estimated) closingTracker.reset() else {
                val times = closingTracker.update(metricDetections, frame.timestamp / 1_000_000L)
                for (i in times.indices) obstacles[i] = obstacles[i].copy(ttcSeconds = times[i])
            }
            RecentGuideScene.publish(capturedAt, now, observations)
            if (!estimated) missingSince = 0L
            depthQuality = if (estimated) "Calibrated model estimate" else "Direct metric depth"
            val heading = (objective as? GuideObjective.Heading)?.direction
            val unranged = UnrangedDetections(boxesWithoutRange)
            val blocked = occupiedDirections(metricDetections, envelope.horizon) + unranged.directions
            val guide = if (!estimated && length > 0.30f)
                geometry.assess(groundPoints, floorHeight != null, envelope, heading,
                    observedAtMillis = frame.timestamp / 1_000_000L, unresolvedDirections = blocked)
            else null
            if (guide == null) geometry.reset()
            guide?.confirmedTerrain?.let { GuideHazardDrafts.remember(it, RouteGuideContext.snapshot(now, capturedAt), now, capturedAt) }
            val obstacle = risk.prioritize(obstacles, false, runtime.profile.sensitivity, envelope.stopRange, estimated)
            val highestRisk = listOfNotNull(obstacle, guide?.hazardEvent, unranged.warning(heading)).maxWithOrNull(
                compareBy<FeedbackEvent> { it.priority }.thenBy { it.risk })
            val target = targetEvent(observations) ?: terrainTarget(guide, obstacles, envelope)
            val explanation = when {
                highestRisk?.priority == Priority.DANGER -> highestRisk.message
                highestRisk != null -> "${highestRisk.message.trimEnd('.')}. Stop and check the corridor with your mobility aid."
                estimated -> "Model-estimated distances. No verified floor or direction clearance. Check with your mobility aid."
                target != null -> target.message
                objective is GuideObjective.Target -> "Requested target is not confirmed in the current view. Keep checking."
                guide == null -> "Hold the phone facing your intended route."
                else -> guide.optionsSummary()
            }
            latestGuidance = now to explanation
            val alternative = guide?.alternative?.takeIf { direction ->
                obstacles.none { it.direction == direction && it.metres <= envelope.horizon }
            }
            val adjusted = if (highestRisk?.priority == Priority.WARNING && alternative != null && heading != null)
                highestRisk.copy(message = highestRisk.message.trimEnd('.') + ". Possible opening ${alternative.spoken}. Stop and check.")
            else highestRisk
            val directionCue = if (heading != null && guide != null && adjusted == null) {
                val requested = guide.corridors.first { it.direction == heading }
                if (requested.hasClearanceEvidence) FeedbackEvent("route-heading-${requested.direction}",
                    Priority.INFO, "Ground observed ${requested.direction.spoken}. Check before moving.", 0.2f,
                    Haptic.NONE, requested.direction.pan)
                else FeedbackEvent("heading-unknown-${requested.direction}", Priority.INFO,
                    "Requested direction unresolved. Stop and check.", 0.2f, Haptic.NONE)
            } else null
            val events = listOfNotNull(adjusted, target, routeEvent(), directionCue)
            post { publishObservation(events) }
            return true
        }

        private fun terrainTarget(assessment: GuideAssessment?, obstacles: List<Obstacle>,
                                  envelope: MobilityEnvelope): FeedbackEvent? {
            val wanted = (objective as? GuideObjective.Target)?.label ?: return null
            val corridors = assessment?.corridors ?: return null
            val match = when (wanted) {
                "stairs", "curb" -> corridors.mapNotNull { it.hazard }
                    .filter { it.kind == TerrainKind.RISE || it.kind == TerrainKind.DROP }.minByOrNull { it.distance }
                "ramp" -> corridors.mapNotNull { it.hazard }
                    .filter { it.kind == TerrainKind.STEEP }.minByOrNull { it.distance }
                else -> null
            }
            if (match != null) return FeedbackEvent("terrain-target-$wanted-${match.direction}", Priority.INFO,
                "Possible ${match.kind.wording.removePrefix("possible ")} ${match.direction.spoken}. Verify the target before moving.",
                0.4f, Haptic.ACTION, match.direction.pan)
            if (wanted !in setOf("opening", "door", "doorway")) return null
            val opening = corridors.firstOrNull { candidate ->
                candidate.hasClearanceEvidence && obstacles.none {
                    it.direction == candidate.direction && it.metres <= envelope.horizon
                }
            } ?: return null
            return FeedbackEvent("terrain-target-opening-${opening.direction}", Priority.INFO,
                "Possible opening ${opening.direction.spoken}. Check for the requested doorway before moving.",
                0.3f, Haptic.NONE, opening.direction.pan)
        }

        private fun processRelative(detections: List<GuideDetection>, map: InverseDepthMap?, capturedAt: Long, now: Long) {
            closingTracker.reset()
            risk.prioritize(emptyList(), false, runtime.profile.sensitivity)
            geometry.reset()
            depthQuality = if (map != null) "Relative camera depth" else depthWorker.status
            val events = relativeObservations(detections, map, capturedAt, now)
            post { publishObservation(events) }
        }

        private fun unavailable(now: Long) {
            closingTracker.reset()
            if (missingSince == 0L) missingSince = now
            geometry.reset()
            depthQuality = "Tracking or depth unavailable"
            latestGuidance = null
            if (now - missingSince < 350) return
            post {
                showStatus("Depth not ready. Move phone gently, keep using your mobility aid.")
                runtime.feedback.replace("guide", listOf(FeedbackEvent("depth-unavailable", Priority.WARNING,
                    "Depth unavailable. Use your mobility aid.", 1f, Haptic.NEAR)))
            }
        }

        private fun fail(message: String) {
            failed = true
            post { stopWithWarning(message) }
        }

        private fun post(action: () -> Unit) {
            activity.runOnUiThread { if (token == generation) action() }
        }

        fun close() {
            detector?.close()
            detector = null
            depthWorker.close()
        }

        fun cancelDepth() { depthWorker.close() }
    }
}

