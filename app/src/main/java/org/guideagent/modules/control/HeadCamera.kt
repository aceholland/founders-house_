/*
 * FaceLandmarker setup adapted from Project Gameface Android (Apache-2.0).
 * Copyright 2024 Google LLC.
 * Changes: Camera2 bounded latest-frame processing, CPU, in-memory images and
 * explicit cancellation for a standalone accessibility service.
 */
package org.guideagent.modules.control

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.view.WindowManager
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarker
import org.guideagent.core.CameraImage
import org.guideagent.core.Profile
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.abs

class HeadCamera(
    private val context: Context,
    private val profile: () -> Profile,
    private val result: (PointerFrame?, Boolean) -> Unit,
    private val error: (String) -> Unit
) {
    private val thread = HandlerThread("GuideFace").apply { start() }
    private val worker = Handler(thread.looper)
    private val tracker = FaceTracker()
    private var model: FaceLandmarker? = null
    private var camera: CameraDevice? = null
    private var capture: CameraCaptureSession? = null
    private var reader: ImageReader? = null
    @Volatile private var active = true
    private var lastProcessed = 0L
    private var previousRotation: Int? = null
    @Suppress("DEPRECATION")
    private val display = context.getSystemService(WindowManager::class.java).defaultDisplay

    @SuppressLint("MissingPermission")
    fun start() {
        worker.post {
            try {
                if (!active) return@post
                model = FaceLandmarker.createFromOptions(context,
                    FaceLandmarker.FaceLandmarkerOptions.builder()
                        .setBaseOptions(BaseOptions.builder().setModelAssetPath("face_landmarker.task").build())
                        .setRunningMode(RunningMode.VIDEO)
                        .setMinFaceDetectionConfidence(0.5f)
                        .setMinTrackingConfidence(0.5f)
                        .setMinFacePresenceConfidence(0.5f)
                        .setNumFaces(1)
                        .setOutputFaceBlendshapes(true).build())
                if (!active) return@post
                val manager = context.getSystemService(CameraManager::class.java)
                val id = manager.cameraIdList.firstOrNull {
                    manager.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) ==
                        CameraCharacteristics.LENS_FACING_FRONT
                } ?: throw IllegalStateException("Front camera unavailable")
                val characteristics = manager.getCameraCharacteristics(id)
                val orientation = characteristics.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 270
                val sizes = characteristics.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
                    ?.getOutputSizes(ImageFormat.YUV_420_888).orEmpty()
                val size = sizes.minByOrNull { abs(it.width - 320) + abs(it.height - 240) }
                    ?: throw IllegalStateException("Front camera image format unavailable")
                val images = ImageReader.newInstance(size.width, size.height, ImageFormat.YUV_420_888, 2)
                reader = images
                images.setOnImageAvailableListener({ source -> analyze(source, orientation) }, worker)
                manager.openCamera(id, object : CameraDevice.StateCallback() {
                    override fun onOpened(device: CameraDevice) {
                        if (!active) { device.close(); return }
                        camera = device
                        configure(device, images)
                    }
                    override fun onDisconnected(device: CameraDevice) { device.close(); fail("Front camera disconnected") }
                    override fun onError(device: CameraDevice, code: Int) { device.close(); fail("Front camera unavailable ($code)") }
                }, worker)
            } catch (exception: Exception) {
                fail(if (model == null) "Face model unavailable. Restart Guide Agent."
                    else "Unable to open the front camera. Check camera access and close other camera apps.")
            } catch (_: LinkageError) {
                fail("Face tracking is unavailable on this device.")
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun configure(device: CameraDevice, images: ImageReader) {
        try {
            device.createCaptureSession(listOf(images.surface), object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(session: CameraCaptureSession) {
                    if (!active) { session.close(); return }
                    capture = session
                    try {
                        val request = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                            addTarget(images.surface)
                        }.build()
                        session.setRepeatingRequest(request, null, worker)
                    } catch (_: Exception) { fail("Could not start the front camera") }
                }
                override fun onConfigureFailed(session: CameraCaptureSession) { fail("Camera configuration failed") }
            }, worker)
        } catch (_: Exception) { fail("Camera configuration failed") }
    }

    private fun analyze(source: ImageReader, orientation: Int) {
        try {
            source.acquireLatestImage()?.use { image ->
                val now = SystemClock.uptimeMillis()
                if (!active || now - lastProcessed < 80) return
                lastProcessed = now
                val detector = model ?: return
                val rotation = frontCameraDegrees(orientation, display.rotation)
                if (rotation != previousRotation) tracker.reset()
                previousRotation = rotation
                val bitmap = CameraImage.fromYuv(image, rotation, 320).bitmap
                val mpImage = BitmapImageBuilder(bitmap).build()
                val landmarks = try { detector.detectForVideo(mpImage, now) }
                finally { mpImage.close() }
                if (active) {
                    val frame = tracker.track(landmarks, profile(), now)
                    result(frame, frame == null && tracker.calibrating)
                }
            }
        } catch (_: Exception) { fail("Face tracking interrupted") }
        catch (_: LinkageError) { fail("Face tracking is unavailable on this device.") }
    }

    private fun fail(message: String) {
        if (!active) return
        active = false
        error(message)
    }

    fun recenter() { if (active) worker.post { tracker.reset() } }

    fun close() {
        active = false
        val released = CountDownLatch(1)
        worker.postAtFrontOfQueue {
            try {
                runCatching { capture?.close() }
                runCatching { camera?.close() }
                runCatching { reader?.close() }
                runCatching { model?.close() }
            } finally { released.countDown() }
        }
        released.await(700, TimeUnit.MILLISECONDS)
        thread.quitSafely()
    }
}

