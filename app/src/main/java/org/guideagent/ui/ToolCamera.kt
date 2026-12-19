package org.guideagent.ui

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import org.guideagent.core.CameraImage
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.abs

/** Explicit, in-memory camera session for the additional tools. Frames are borrowed only during the callback. */
internal class ToolCamera(
    private val context: Context,
    private val front: Boolean,
    private val maxSide: Int,
    private val intervalMs: Long,
    private val onFrame: (Bitmap, Long) -> Unit,
    private val onStatus: (String) -> Unit,
    private val onFailure: (String) -> Unit
) {
    private val thread = HandlerThread("GuideAgentToolCamera").apply { start() }
    private val worker = Handler(thread.looper)
    @Volatile private var running = true
    @Volatile private var camera: CameraDevice? = null
    private var capture: CameraCaptureSession? = null
    private var reader: ImageReader? = null
    private var lastFrame = 0L

    @SuppressLint("MissingPermission")
    fun start() {
        worker.post {
            try {
                if (!running) return@post
                val manager = context.getSystemService(CameraManager::class.java)
                val facing = if (front) CameraCharacteristics.LENS_FACING_FRONT else CameraCharacteristics.LENS_FACING_BACK
                val id = manager.cameraIdList.firstOrNull {
                    manager.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == facing
                } ?: error("Requested camera unavailable")
                val characteristics = manager.getCameraCharacteristics(id)
                val orientation = characteristics.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90
                val afModes = characteristics.get(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES) ?: intArrayOf()
                val sizes = characteristics.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
                    ?.getOutputSizes(ImageFormat.YUV_420_888).orEmpty()
                val size = sizes.minByOrNull {
                    abs(maxOf(it.width, it.height) - maxSide) + abs(minOf(it.width, it.height) - maxSide * 3 / 4)
                } ?: error("Camera format unavailable")
                val images = ImageReader.newInstance(size.width, size.height, ImageFormat.YUV_420_888, 2)
                reader = images
                images.setOnImageAvailableListener({ source -> analyze(source, orientation) }, worker)
                manager.openCamera(id, object : CameraDevice.StateCallback() {
                    override fun onOpened(device: CameraDevice) {
                        if (!running) { device.close(); return }
                        camera = device
                        configure(device, images, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE in afModes)
                    }
                    override fun onDisconnected(device: CameraDevice) {
                        device.close()
                        fail("Camera disconnected.")
                    }
                    override fun onError(device: CameraDevice, error: Int) {
                        device.close()
                        fail("Camera unavailable ($error).")
                    }
                }, worker)
            } catch (_: Exception) {
                fail("Unable to open the camera. Check permission and device support.")
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun configure(device: CameraDevice, images: ImageReader, continuousFocus: Boolean) {
        try {
            device.createCaptureSession(listOf(images.surface), object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(session: CameraCaptureSession) {
                    if (!running) { session.close(); return }
                    capture = session
                    try {
                        val request = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                            addTarget(images.surface)
                            if (continuousFocus) {
                                set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
                            }
                        }.build()
                        session.setRepeatingRequest(request, null, worker)
                        onStatus("Camera ready.")
                    } catch (_: Exception) { fail("Could not start camera frames.") }
                }
                override fun onConfigureFailed(session: CameraCaptureSession) {
                    fail("Camera configuration failed.")
                }
            }, worker)
        } catch (_: Exception) { fail("Camera configuration failed.") }
    }

    private fun analyze(source: ImageReader, orientation: Int) {
        try {
            source.acquireLatestImage()?.use { image ->
                val now = SystemClock.uptimeMillis()
                if (!running || now - lastFrame < intervalMs.coerceAtLeast(25L)) return
                lastFrame = now
                val bitmap = CameraImage.fromYuv(image, orientation, maxSide).bitmap
                try {
                    if (running) onFrame(bitmap, now)
                } finally { bitmap.recycle() }
            }
        } catch (_: Exception) { fail("Camera analysis stopped. Start again to retry.") }
        catch (_: LinkageError) { fail("Offline camera inference is unavailable on this device.") }
    }

    private fun fail(message: String) {
        if (!running) return
        running = false
        onFailure(message)
    }

    fun close(onReleased: () -> Unit = {}) {
        running = false
        runCatching { camera?.close() }
        val released = CountDownLatch(1)
        val release = {
            try {
                runCatching { capture?.close() }
                runCatching { camera?.close() }
                runCatching { reader?.close() }
                onReleased()
            } finally { released.countDown() }
        }
        if (Looper.myLooper() == thread.looper) release()
        else {
            if (worker.postAtFrontOfQueue { release() }) {
                released.await(1200, TimeUnit.MILLISECONDS)
            }
        }
        thread.quitSafely()
    }
}
