/*
 * MediaPipe ObjectDetector initialization adapted from the Apache-2.0 Android sample.
 * Copyright 2026 The MediaPipe Authors.
 */
package org.guideagent.modules.guide

import android.content.Context
import android.graphics.Bitmap
import android.os.SystemClock
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.objectdetector.ObjectDetector
import org.guideagent.core.FeedbackEvent
import org.guideagent.core.Haptic
import org.guideagent.core.Priority
import org.guideagent.ui.ToolCamera

internal data class GuideDetection(
    val label: String,
    val left: Float,
    val top: Float,
    val right: Float,
    val bottom: Float
) {
    val direction: Direction get() = directionFromCenter((left + right) / 2f)
    val area: Float get() = (right - left) * (bottom - top)
    val centreX: Float get() = (left + right) / 2f
    val centreY: Float get() = (top + bottom) / 2f
    val inImagePath: Boolean get() = left < 0.65f && right > 0.35f

    fun overlaps(direction: Direction): Boolean = when (direction) {
        Direction.LEFT -> directionFromCenter(left) == Direction.LEFT
        Direction.RIGHT -> directionFromCenter(right) == Direction.RIGHT
        Direction.AHEAD -> inImagePath
    }
}

internal class GuideObjectDetector(context: Context) : AutoCloseable {
    private val detector = ObjectDetector.createFromOptions(context,
        ObjectDetector.ObjectDetectorOptions.builder()
            .setBaseOptions(BaseOptions.builder().setModelAssetPath("efficientdet_lite0_int8.tflite").build())
            .setRunningMode(RunningMode.IMAGE)
            .setScoreThreshold(0.38f)
            .setMaxResults(12).build())

    fun detect(bitmap: Bitmap): List<GuideDetection> {
        // MPImage.close() recycles its Bitmap. The Guide depth pipeline still needs the camera frame.
        val detectorBitmap = requireNotNull(bitmap.copy(Bitmap.Config.ARGB_8888, false))
        val image = BitmapImageBuilder(detectorBitmap).build()
        val detections = try { detector.detect(image).detections() } finally { image.close() }
        return detections.mapNotNull { detection ->
            val box = detection.boundingBox()
            val label = detection.categories().firstOrNull()?.categoryName()?.takeIf { it.isNotBlank() }
                ?: return@mapNotNull null
            val left = (box.left / bitmap.width).coerceIn(0f, 1f)
            val right = (box.right / bitmap.width).coerceIn(0f, 1f)
            val top = (box.top / bitmap.height).coerceIn(0f, 1f)
            val bottom = (box.bottom / bitmap.height).coerceIn(0f, 1f)
            if (left < right && top < bottom) GuideDetection(label, left, top, right, bottom) else null
        }
    }

    override fun close() = detector.close()
}

/** Monocular predictions can rank objects, but an uncalibrated result carries no metric claim. */
internal fun relativeGuideEvent(detections: List<GuideDetection>, depth: InverseDepthMap?,
                               heading: Direction? = null): FeedbackEvent? {
    // Keep central warnings first. An explicit side check can also report a peripheral box.
    val candidates = detections.filter { it.inImagePath && it.area >= 0.035f }.ifEmpty {
        if (heading == null) return null
        detections.filter { it.overlaps(heading) }
    }
    val predicted = candidates.mapNotNull { item ->
        depth?.boxPrediction(item.left, item.top, item.right, item.bottom)?.let { item to it }
    }
    val item = predicted.maxByOrNull { it.second }?.first ?: candidates.maxByOrNull { it.area }
    if (item == null) return null
    return FeedbackEvent("relative-${item.label}-${item.direction}", Priority.WARNING,
        "${item.label.replaceFirstChar { it.uppercase() }}, ${item.direction.spoken}, distance unavailable.",
        1f + item.area, Haptic.DISTANT, item.direction.pan)
}

/** Camera-only fallback for phones which cannot initialize ARCore. All pixels remain transient. */
internal class RelativeGuideCamera(
    private val context: Context,
    private val frameResult: (List<GuideDetection>, InverseDepthMap?, Long, String) -> Unit,
    private val status: (String) -> Unit,
    private val failure: (String) -> Unit
) {
    private var detector: GuideObjectDetector? = null
    @Volatile private var closed = false
    private val depthWorker = GuidelineDepthWorker(context)
    private val camera = ToolCamera(context, false, 320, 95L, { bitmap, _ ->
        val active = detector ?: GuideObjectDetector(context).also { detector = it }
        val started = SystemClock.elapsedRealtime()
        val depthTask = depthWorker.start(bitmap, started)
        val detections = active.detect(bitmap)
        val estimate = depthWorker.currentEstimate(depthTask, started)
        if (!closed) frameResult(detections, estimate, SystemClock.elapsedRealtime() - started, depthWorker.status)
    }, status, failure)

    fun start() = camera.start()

    fun close() {
        if (closed) return
        closed = true
        depthWorker.close()
        camera.close {
            detector?.close()
            detector = null
        }
    }
}
