package org.guideagent.modules.extended

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarker
import org.tensorflow.lite.DataType
import org.tensorflow.lite.Interpreter
import java.io.FileInputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.FileChannel

internal sealed interface KnownFaceReading {
    data class Embedding(val vector: FloatArray) : KnownFaceReading
    data class Unclear(val message: String) : KnownFaceReading
}

/** Uses transient landmarks only for crop alignment and a separate Intel model for face embeddings. */
internal fun detectKnownFace(context: Context, bitmap: Bitmap): KnownFaceReading {
    val detector = FaceLandmarker.createFromOptions(context,
        FaceLandmarker.FaceLandmarkerOptions.builder()
            .setBaseOptions(BaseOptions.builder().setModelAssetPath("face_landmarker.task").build())
            .setRunningMode(RunningMode.IMAGE)
            .setMinFaceDetectionConfidence(0.60f)
            .setMinFacePresenceConfidence(0.60f)
            .setNumFaces(3).build())
    val landmarks = try {
        // The subsequent face alignment needs the original; closing MPImage recycles its own Bitmap.
        val landmarkBitmap = requireNotNull(bitmap.copy(Bitmap.Config.ARGB_8888, false))
        val image = BitmapImageBuilder(landmarkBitmap).build()
        val faces = try { detector.detect(image).faceLandmarks() } finally { image.close() }
        if (faces.isEmpty()) return KnownFaceReading.Unclear("No clear face was detected. Centre the person's full face.")
        if (faces.size != 1) return KnownFaceReading.Unclear("More than one face was detected. Aim at one consenting person.")
        faces.single()
    } finally {
        detector.close()
    }
    if (landmarks.size < 364) return KnownFaceReading.Unclear("Face alignment was unavailable. Try a frontal view.")
    fun point(index: Int) = FacePoint(landmarks[index].x() * bitmap.width, landmarks[index].y() * bitmap.height)
    fun midpoint(first: Int, second: Int): FacePoint {
        val a = point(first)
        val b = point(second)
        return FacePoint((a.x + b.x) / 2, (a.y + b.y) / 2)
    }
    val eyes = listOf(midpoint(33, 133), midpoint(362, 263)).sortedBy { it.x }
    val mouth = listOf(point(61), point(291)).sortedBy { it.x }
    val alignment = KnownFaceAlignment.estimate(eyes + point(1) + mouth, bitmap.width, bitmap.height)
        ?: return KnownFaceReading.Unclear("A full, frontal face is needed. Move closer and keep the camera steady.")

    val side = KnownFaceAlignment.SIDE
    val crop = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)
    val pixels = IntArray(side * side)
    val input = ByteBuffer.allocateDirect(side * side * 3 * 4).order(ByteOrder.nativeOrder())
    try {
        val matrix = Matrix().apply {
            setValues(floatArrayOf(alignment.a, -alignment.b, alignment.tx,
                alignment.b, alignment.a, alignment.ty, 0f, 0f, 1f))
        }
        Canvas(crop).drawBitmap(bitmap, matrix, Paint(Paint.FILTER_BITMAP_FLAG))
        crop.getPixels(pixels, 0, side, 0, 0, side, side)
        if (!sufficientLighting(pixels)) {
            return KnownFaceReading.Unclear("Face lighting or contrast is too low for a confident match. Try even lighting.")
        }
        for (pixel in pixels) {
            input.putFloat(Color.red(pixel) / 127.5f - 1f)
            input.putFloat(Color.green(pixel) / 127.5f - 1f)
            input.putFloat(Color.blue(pixel) / 127.5f - 1f)
        }
        input.rewind()
        val model = context.assets.openFd("intel0095_float32.tflite").use { asset ->
            FileInputStream(asset.fileDescriptor).channel.use { channel ->
                channel.map(FileChannel.MapMode.READ_ONLY, asset.startOffset, asset.declaredLength)
            }
        }
        val output = Array(1) { FloatArray(KnownPersonMatcher.DIMENSIONS) }
        try {
            Interpreter(model, Interpreter.Options().setNumThreads(2)).use { interpreter ->
                check(interpreter.getInputTensor(0).dataType() == DataType.FLOAT32 &&
                    interpreter.getInputTensor(0).shape().contentEquals(intArrayOf(1, side, side, 3)))
                check(interpreter.getOutputTensor(0).dataType() == DataType.FLOAT32 &&
                    interpreter.getOutputTensor(0).shape().contentEquals(intArrayOf(1, KnownPersonMatcher.DIMENSIONS)))
                interpreter.run(input, output)
            }
            val vector = KnownPersonMatcher.unitVector(output[0])
                ?: return KnownFaceReading.Unclear("No usable face embedding was produced.")
            return KnownFaceReading.Embedding(vector)
        } finally {
            output[0].fill(0f)
        }
    } finally {
        pixels.fill(0)
        input.clear()
        while (input.remaining() >= 4) input.putFloat(0f)
        crop.eraseColor(Color.BLACK)
        crop.recycle()
    }
}

private fun sufficientLighting(pixels: IntArray): Boolean {
    var sum = 0.0
    var squared = 0.0
    for (pixel in pixels) {
        val value = 0.299 * Color.red(pixel) + 0.587 * Color.green(pixel) + 0.114 * Color.blue(pixel)
        sum += value
        squared += value * value
    }
    val mean = sum / pixels.size
    val variance = squared / pixels.size - mean * mean
    return mean in 28.0..228.0 && variance >= 65.0
}
