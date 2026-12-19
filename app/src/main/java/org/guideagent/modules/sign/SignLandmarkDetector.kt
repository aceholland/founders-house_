package org.guideagent.modules.sign

import android.content.Context
import android.graphics.Bitmap
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.components.containers.NormalizedLandmark
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.handlandmarker.HandLandmarker
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker

/** Synchronous, local VIDEO-mode inference. The caller owns the camera bitmap. */
internal class SignLandmarkDetector(context: Context) {
    private val hand = HandLandmarker.createFromOptions(context.applicationContext,
        HandLandmarker.HandLandmarkerOptions.builder()
            .setBaseOptions(BaseOptions.builder().setModelAssetPath("hand_landmarker.task").build())
            .setRunningMode(RunningMode.VIDEO)
            .setNumHands(2)
            .setMinHandDetectionConfidence(0.55f)
            .setMinHandPresenceConfidence(0.55f)
            .setMinTrackingConfidence(0.55f)
            .build())
    private val pose = try {
        PoseLandmarker.createFromOptions(context.applicationContext,
            PoseLandmarker.PoseLandmarkerOptions.builder()
                .setBaseOptions(BaseOptions.builder().setModelAssetPath("pose_landmarker_lite.task").build())
                .setRunningMode(RunningMode.VIDEO)
                .setNumPoses(1)
                .setMinPoseDetectionConfidence(0.55f)
                .setMinPosePresenceConfidence(0.55f)
                .setMinTrackingConfidence(0.55f)
                .setOutputSegmentationMasks(false)
                .build())
    } catch (error: RuntimeException) {
        runCatching { hand.close() }
        throw error
    }

    fun detect(bitmap: Bitmap, timestampMs: Long): SignFrame? {
        val image = BitmapImageBuilder(bitmap).build()
        try {
            val body = pose.detectForVideo(image, timestampMs).landmarks().firstOrNull() ?: return null
            val hands = hand.detectForVideo(image, timestampMs).landmarks()
            val aspect = bitmap.height.toFloat() / bitmap.width
            fun point(landmark: NormalizedLandmark) =
                SignPoint(landmark.x(), landmark.y() * aspect, landmark.z())
            val observed = body.map { landmark ->
                ObservedSignPoint(point(landmark),
                    minOf(landmark.visibility().orElse(1f), landmark.presence().orElse(1f)))
            }
            return normalizeSignFrame(observed, hands.map { landmarks -> landmarks.map(::point) })
        } finally {
            image.close()
        }
    }

    fun close() {
        runCatching { hand.close() }
        runCatching { pose.close() }
    }
}
