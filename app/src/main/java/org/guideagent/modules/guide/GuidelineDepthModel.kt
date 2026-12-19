package org.guideagent.modules.guide

import android.content.Context
import android.graphics.Bitmap
import android.util.Log
import com.google.ar.core.Frame
import org.guideagent.core.CameraImage
import org.tensorflow.lite.DataType
import org.tensorflow.lite.Interpreter
import java.io.FileInputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.FileChannel
import kotlin.math.sqrt

internal class InverseDepthMap(
    private val values: FloatArray,
    private val cropLeft: Float,
    private val cropTop: Float,
    private val cropWidth: Float,
    private val cropHeight: Float
) {
    fun prediction(x: Float, y: Float): Float? {
        val u = (x - cropLeft) / cropWidth
        val v = (y - cropTop) / cropHeight
        if (u !in 0f..0.99999f || v !in 0f..0.99999f) return null
        return values[(v * SIZE).toInt() * SIZE + (u * SIZE).toInt()].takeIf { it.isFinite() }
    }

    fun boxPrediction(left: Float, top: Float, right: Float, bottom: Float): Float? {
        val samples = (1..3).flatMap { x -> (1..3).mapNotNull { y ->
            prediction(left + (right - left) * x / 4, top + (bottom - top) * y / 4)
        } }.sorted()
        return samples.takeIf { it.size >= 4 }?.let { it[it.size / 2] }
    }

    companion object { const val SIZE = 192 }
}

/** Google Research Project Guideline's published Apache-2.0 MobileNetV2/U-Net depth model. */
internal class GuidelineDepthModel(context: Context) : AutoCloseable {
    private val model = context.assets.openFd("guideline_depth.tflite").use { asset ->
        FileInputStream(asset.fileDescriptor).channel.use { channel ->
            channel.map(FileChannel.MapMode.READ_ONLY, asset.startOffset, asset.declaredLength)
        }
    }
    private val interpreter = Interpreter(model, Interpreter.Options().setNumThreads(2).setCancellable(true))
    private val size = InverseDepthMap.SIZE
    private val pixels = IntArray(size * size)
    private val input = ByteBuffer.allocateDirect(size * size * 3).order(ByteOrder.nativeOrder())
    private val output = ByteBuffer.allocateDirect(size * size * 4).order(ByteOrder.nativeOrder())
    private var reportedInvalidOutput = false

    init {
        try {
            check(interpreter.getInputTensor(0).dataType() == DataType.UINT8 &&
                interpreter.getInputTensor(0).shape().contentEquals(intArrayOf(1, size, size, 3))) {
                "Unexpected Guideline depth input tensor ${interpreter.getInputTensor(0).shape().contentToString()}"
            }
            check(interpreter.getOutputTensor(0).dataType() == DataType.FLOAT32 &&
                interpreter.getOutputTensor(0).shape().contentEquals(intArrayOf(1, size, size, 1))) {
                "Unexpected Guideline depth output tensor ${interpreter.getOutputTensor(0).shape().contentToString()}"
            }
        } catch (error: Exception) {
            interpreter.close()
            throw error
        }
    }

    fun estimate(bitmap: Bitmap): InverseDepthMap? {
        val edge = minOf(bitmap.width, bitmap.height)
        val left = (bitmap.width - edge) / 2
        val top = (bitmap.height - edge) / 2
        val cropped = Bitmap.createBitmap(bitmap, left, top, edge, edge)
        val resized = Bitmap.createScaledBitmap(cropped, size, size, true)
        try {
            resized.getPixels(pixels, 0, size, 0, 0, size, size)
            input.clear()
            for (pixel in pixels) {
                input.put((pixel shr 16 and 255).toByte())
                input.put((pixel shr 8 and 255).toByte())
                input.put((pixel and 255).toByte())
            }
            input.rewind()
            output.clear()
            interpreter.run(input, output)
            output.rewind()
            val values = FloatArray(size * size)
            output.asFloatBuffer().get(values)
            if (values.count { it.isFinite() } < values.size * 0.95f) {
                if (!reportedInvalidOutput) {
                    Log.w("GuideDepth", "The depth model returned insufficient finite predictions.")
                    reportedInvalidOutput = true
                }
                return null
            }
            reportedInvalidOutput = false
            return InverseDepthMap(values, left.toFloat() / bitmap.width, top.toFloat() / bitmap.height,
                edge.toFloat() / bitmap.width, edge.toFloat() / bitmap.height)
        } finally {
            if (resized !== bitmap && resized !== cropped) resized.recycle()
            if (cropped !== bitmap) cropped.recycle()
        }
    }

    override fun close() = interpreter.close()

    /** Stop a pending native invocation before releasing the interpreter on its own worker. */
    fun cancel() = runCatching { interpreter.setCancelled(true) }
}

/** Align a monocular prediction to high-confidence ARCore VIO landmarks from this session. */
internal fun alignGuidelineDepth(frame: Frame, image: CameraImage, map: InverseDepthMap): InverseDepthCalibration? {
    val intrinsics = frame.camera.imageIntrinsics
    val dimensions = intrinsics.imageDimensions
    val focal = intrinsics.focalLength
    val centre = intrinsics.principalPoint
    val inversePose = frame.camera.pose.inverse()
    val anchors = mutableListOf<DepthAnchor>()
    frame.acquirePointCloud().use { cloud ->
        if (cloud.timestamp <= 0L || cloud.timestamp > frame.timestamp ||
            frame.timestamp - cloud.timestamp > 400_000_000L) return null
        val points = cloud.points
        val start = points.position()
        val count = points.remaining() / 4
        val stride = maxOf(1, count / 240)
        for (i in 0 until count step stride) {
            val offset = start + i * 4
            if (points.get(offset + 3) < 0.65f) continue
            val point = inversePose.transformPoint(floatArrayOf(points.get(offset), points.get(offset + 1), points.get(offset + 2)))
            val z = -point[2]
            if (!z.isFinite() || z !in 0.30f..8f) continue
            val rawX = (centre[0] + point[0] * focal[0] / z) / dimensions[0]
            val rawY = (centre[1] - point[1] * focal[1] / z) / dimensions[1]
            if (rawX !in 0f..1f || rawY !in 0f..1f) continue
            val (x, y) = image.uprightNormalized(rawX, rawY)
            map.prediction(x, y)?.let { anchors += DepthAnchor(it, z) }
        }
    }
    return InverseDepthCalibration.fit(anchors)
}

internal class EstimatedDepthSampler(
    frame: Frame,
    private val cameraImage: CameraImage,
    private val map: InverseDepthMap,
    private val calibration: InverseDepthCalibration
) : MetricDepthSampler {
    private val dimensions = frame.camera.imageIntrinsics.imageDimensions
    private val focal = frame.camera.imageIntrinsics.focalLength
    private val centre = frame.camera.imageIntrinsics.principalPoint
    private val pose = frame.camera.pose
    override var validPoints = 0
        private set

    override fun point(x: Float, y: Float): DepthPoint? {
        val prediction = map.prediction(x, y) ?: return null
        val z = calibration.estimate(prediction) ?: return null
        val (rawX, rawY) = cameraImage.rawNormalized(x, y)
        val cx = (rawX * dimensions[0] - centre[0]) / focal[0] * z
        val cy = -(rawY * dimensions[1] - centre[1]) / focal[1] * z
        validPoints++
        return DepthPoint(sqrt(cx * cx + cy * cy + z * z), pose.transformPoint(floatArrayOf(cx, cy, -z)))
    }
}
