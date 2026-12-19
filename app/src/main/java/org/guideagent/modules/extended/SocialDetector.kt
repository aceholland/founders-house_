/*
 * FaceLandmarker setup adapted from Project Gameface Android FaceLandmarkerHelper.
 * Copyright 2024 Google LLC. Licensed under Apache-2.0.
 * Changes: synchronous CPU snapshot, multiple-face presence and named shape summaries.
 */
package org.guideagent.modules.extended

import android.content.Context
import android.graphics.Bitmap
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarker
import org.guideagent.modules.guide.directionFromCenter

internal fun detectSocialCues(context: Context, bitmap: Bitmap): SocialCueReading {
    val detector = FaceLandmarker.createFromOptions(context,
        FaceLandmarker.FaceLandmarkerOptions.builder()
            .setBaseOptions(BaseOptions.builder().setModelAssetPath("face_landmarker.task").build())
            .setRunningMode(RunningMode.IMAGE)
            .setMinFaceDetectionConfidence(0.5f)
            .setMinFacePresenceConfidence(0.5f)
            .setNumFaces(3)
            .setOutputFaceBlendshapes(true).build())
    try {
        val mpImage = BitmapImageBuilder(bitmap).build()
        val result = try { detector.detect(mpImage) }
        finally { mpImage.close() }
        val count = result.faceLandmarks().size
        val positions = result.faceLandmarks().mapNotNull { face ->
            face.getOrNull(1)?.x()?.takeIf { it.isFinite() && it in 0f..1f }?.let(::directionFromCenter)
        }
        val scores = if (count == 1) {
            result.faceBlendshapes().orElse(emptyList()).firstOrNull().orEmpty()
                .associate { it.categoryName() to it.score() }
        } else emptyMap()
        return readSocialCues(count, scores, positions)
    } finally {
        detector.close()
    }
}
