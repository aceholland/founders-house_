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
import android.os.SystemClock
import android.view.Surface
import android.widget.FrameLayout
import com.google.ar.core.Config
import com.google.ar.core.Frame
import com.google.ar.core.Plane
import com.google.ar.core.Session
import com.google.ar.core.TrackingState
import com.google.ar.core.exceptions.NotYetAvailableException
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.objectdetector.ObjectDetector
import org.guideagent.core.AgentRuntime
import org.guideagent.core.CameraImage
import org.guideagent.core.FeedbackEvent
import org.guideagent.core.Haptic
import org.guideagent.core.Priority
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.abs

class GuideModule(
    private val activity: Activity,
    private val runtime: AgentRuntime,
    private val surfaceContainer: FrameLayout,
    private val status: (String) -> Unit,
    private val ended: () -> Unit = {}
) {
    private var session: Session? = null
    private var surface: GLSurfaceView? = null
    private var renderer: GuideRenderer? = null
    private var generation = 0

    fun start(): Boolean {
        stop()
        RecentGuideScene.clear()
        val token = generation
        var created: Session? = null
        try {
            // Google Play Services for AR must be provisioned before airplane mode.
            // Never request a runtime installation or download.
            created = Session(activity)
            check(created.isDepthModeSupported(Config.DepthMode.AUTOMATIC)) {
                "ARCore metric depth unsupported"
            }
            val config = created.config.apply {
                depthMode = Config.DepthMode.AUTOMATIC
                planeFindingMode = Config.PlaneFindingMode.HORIZONTAL
                lightEstimationMode = Config.LightEstimationMode.DISABLED
                updateMode = Config.UpdateMode.LATEST_CAMERA_IMAGE
            }
            created.configure(config)
            val cameraId = created.cameraConfig.cameraId
            val cameraManager = activity.getSystemService(CameraManager::class.java)
            val orientation = cameraManager.getCameraCharacteristics(cameraId)
                .get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90
            val newRenderer = GuideRenderer(created, orientation, token)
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
            status("Guide warming up. Hold the phone upright at waist height and move slowly.")
            return true
        } catch (error: Exception) {
            if (session === created) stop() else runCatching { created?.close() }
            session = null
            status("Guide unavailable. This demo needs a Depth-supported phone with Google Play Services for AR installed.")
            runtime.feedback.replace("guide", listOf(FeedbackEvent("guide-unavailable", Priority.WARNING,
                "Guide unavailable. Use your cane.", 1f, Haptic.NEAR)))
            return false
        }
    }

    fun stop() {
        generation++
        surface?.onPause()
        surface?.let { surfaceContainer.removeView(it) }
        surface = null
        renderer?.close()
        renderer = null
        runCatching { session?.pause() }
        runCatching { session?.close() }
        session = null
        runtime.feedback.clear("guide")
    }

    private inner class GuideRenderer(
        private val arSession: Session,
        private val rotation: Int,
        private val token: Int
    ) : GLSurfaceView.Renderer {
        private var detector: ObjectDetector? = null
        private val risk = GuideRisk()
        private var lastFrame = 0L
        private var lastProcessed = 0L
        private var lastReport = SystemClock.elapsedRealtime()
        private var frames = 0
        private var floorHeight: Float? = null
        private var dropFrames = 0
        private var missingSince = 0L
        private var failed = false

        override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
            val names = IntArray(1)
            GLES20.glGenTextures(1, names, 0)
            GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, names[0])
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
            arSession.setCameraTextureName(names[0])
            try {
                detector?.close()
                detector = ObjectDetector.createFromOptions(activity,
                    ObjectDetector.ObjectDetectorOptions.builder()
                        .setBaseOptions(BaseOptions.builder()
                            .setModelAssetPath("efficientdet_lite0_int8.tflite").build())
                        .setRunningMode(RunningMode.IMAGE)
                        .setScoreThreshold(0.38f)
                        .setMaxResults(12).build())
            } catch (_: RuntimeException) {
                fail("Could not load the offline object detector")
            }
        }

        override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
            arSession.setDisplayGeometry(Surface.ROTATION_0, width.coerceAtLeast(1), height.coerceAtLeast(1))
        }

        override fun onDrawFrame(gl: GL10?) {
            if (failed) return
            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
            val start = SystemClock.elapsedRealtime()
            try {
                val frame = arSession.update()
                if (frame.timestamp == lastFrame || start - lastProcessed < 80) return
                lastFrame = frame.timestamp
                lastProcessed = start
                if (frame.camera.trackingState != TrackingState.TRACKING) {
                    unavailable(start)
                    return
                }
                val activeDetector = detector ?: return
                frame.acquireCameraImage().use { camera ->
                    val capturedAt = System.currentTimeMillis()
                    frame.acquireDepthImage16Bits().use { depth ->
                        // ARCore can return a prior depth image when a current map is unavailable.
                        val currentDepth = depth.timestamp > 0L &&
                            (depth.timestamp == frame.timestamp || depth.timestamp == camera.timestamp)
                        val image = CameraImage.fromYuv(camera, rotation)
                        try {
                            val sampler = DepthSampler(frame, depth, image)
                            val mpImage = BitmapImageBuilder(image.bitmap).build()
                            val detections = try { activeDetector.detect(mpImage).detections() }
                            finally { mpImage.close() }
                            val obstacles = mutableListOf<Obstacle>()
                            val observations = mutableListOf<SceneObservation>()
                            for (detection in detections) {
                                val box = detection.boundingBox()
                                val left = box.left / image.bitmap.width
                                val right = box.right / image.bitmap.width
                                val top = box.top / image.bitmap.height
                                val bottom = box.bottom / image.bitmap.height
                                val metres = sampler.objectDistance(left, top, right, bottom)
                                val label = detection.categories().firstOrNull()?.categoryName()?.takeIf { it.isNotBlank() }
                                val center = (left + right) / 2
                                val direction = directionFromCenter(center)
                                if (label != null && center.isFinite()) {
                                    observations += SceneObservation(label, direction, if (currentDepth) metres else null)
                                }
                                if (metres == null) continue
                                obstacles += Obstacle(label ?: "obstacle", direction, metres,
                                    left < 0.65f && right > 0.35f)
                            }
                            RecentGuideScene.publish(capturedAt, start, observations)
                            updateFloor(frame)
                            val drop = checkDepthGeometry(sampler, obstacles)
                            if (sampler.validPoints < 3) { unavailable(start); return }
                            missingSince = 0L
                            val event = risk.prioritize(obstacles, drop, runtime.profile.sensitivity)
                            post { runtime.feedback.replace("guide", listOfNotNull(event)) }
                        } finally { image.bitmap.recycle() }
                    }
                }
                frames++
                val elapsed = SystemClock.elapsedRealtime() - lastReport
                if (elapsed >= 1000) {
                    val fps = frames * 1000 / elapsed
                    val latency = SystemClock.elapsedRealtime() - start
                    val floor = if (floorHeight == null) "Locating floor" else "Floor observed"
                    post { status("Guide active · $fps processed fps · $latency ms · $floor") }
                    lastReport = SystemClock.elapsedRealtime()
                    frames = 0
                }
            } catch (_: NotYetAvailableException) {
                unavailable(start)
            } catch (_: Exception) {
                fail("Guide sensor or inference stopped")
            }
        }

        private fun updateFloor(frame: Frame) {
            val cameraY = frame.camera.pose.ty()
            if (floorHeight != null) return
            floorHeight = arSession.getAllTrackables(Plane::class.java)
                .filter { it.type == Plane.Type.HORIZONTAL_UPWARD_FACING &&
                    it.trackingState == TrackingState.TRACKING && it.subsumedBy == null &&
                    cameraY - it.centerPose.ty() in 0.60f..1.45f &&
                    it.extentX > 0.45f && it.extentZ > 0.45f }
                .minByOrNull { abs(cameraY - it.centerPose.ty() - 1f) }?.centerPose?.ty()
        }

        private fun checkDepthGeometry(sampler: DepthSampler, objects: MutableList<Obstacle>): Boolean {
            val floor = floorHeight
            var dropPoints = 0
            for (x in listOf(0.25f, 0.4f, 0.5f, 0.6f, 0.75f)) {
                val closePoints = mutableListOf<Float>()
                for (y in listOf(0.28f, 0.42f, 0.56f, 0.7f, 0.82f)) {
                    val point = sampler.point(x, y) ?: continue
                    if (floor != null && x in 0.4f..0.6f && y >= 0.56f &&
                        point.world[1] < floor - 0.23f && point.metres in 0.6f..2.8f) dropPoints++
                    val aboveFloor = floor?.let { point.world[1] > it + 0.16f } ?: (y <= 0.56f)
                    if (aboveFloor && point.metres <= 2.8f) closePoints += point.metres
                }
                if (closePoints.size >= 2 && objects.none {
                        it.direction == directionFromCenter(x) && abs(it.metres - closePoints.min()) < 0.4f
                    }) {
                    objects += Obstacle("obstacle", directionFromCenter(x), closePoints.sorted()[closePoints.size / 2],
                        x in 0.35f..0.65f)
                }
            }
            dropFrames = if (dropPoints >= 3) dropFrames + 1 else 0
            return dropFrames >= 2
        }

        private fun unavailable(now: Long) {
            if (missingSince == 0L) missingSince = now
            dropFrames = 0
            if (now - missingSince < 350) return
            post {
                status("Depth not ready. Move phone gently, keep using your cane.")
                runtime.feedback.replace("guide", listOf(FeedbackEvent("depth-unavailable", Priority.WARNING,
                    "Depth unavailable. Use your cane.", 1f, Haptic.NEAR)))
            }
        }

        private fun fail(message: String) {
            failed = true
            post {
                stop()
                status(message)
                runtime.feedback.replace("guide", listOf(FeedbackEvent("guide-error", Priority.WARNING,
                    "Guide stopped. Use your cane.", 1f, Haptic.NEAR)))
                ended()
            }
        }

        private fun post(action: () -> Unit) {
            activity.runOnUiThread { if (token == generation) action() }
        }

        fun close() { detector?.close(); detector = null }
    }
}

