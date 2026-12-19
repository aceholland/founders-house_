/*
 * ObjectDetector setup adapted from the MediaPipe Android object detection sample.
 * Copyright 2022 The TensorFlow Authors. Licensed under Apache-2.0.
 * Changes: synchronous single-frame analysis and derived text-only scene observations.
 */
package org.guideagent.modules.extended

import android.content.Context
import android.graphics.Bitmap
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.objectdetector.ObjectDetector
import org.guideagent.modules.guide.SceneObservation
import org.guideagent.modules.guide.SceneSnapshot
import org.guideagent.modules.guide.SceneSource
import org.guideagent.modules.guide.directionFromCenter

internal fun detectCameraScene(context: Context, bitmap: Bitmap): SceneSnapshot {
    val capturedAt = System.currentTimeMillis()
    val width = bitmap.width
    val detector = ObjectDetector.createFromOptions(context,
        ObjectDetector.ObjectDetectorOptions.builder()
            .setBaseOptions(BaseOptions.builder()
                .setModelAssetPath("efficientdet_lite0_int8.tflite").build())
            .setRunningMode(RunningMode.IMAGE)
            .setScoreThreshold(0.38f)
            .setMaxResults(12).build())
    try {
        val mpImage = BitmapImageBuilder(bitmap).build()
        val detections = try { detector.detect(mpImage).detections() }
        finally { mpImage.close() }
        val objects = detections.mapNotNull { detection ->
            val label = detection.categories().firstOrNull()?.categoryName()?.takeIf { it.isNotBlank() }
                ?: return@mapNotNull null
            val center = detection.boundingBox().centerX() / width
            if (!center.isFinite()) return@mapNotNull null
            SceneObservation(label, directionFromCenter(center))
        }
        return SceneSnapshot(capturedAt, SceneSource.CAMERA, objects)
    } finally {
        detector.close()
    }
}
