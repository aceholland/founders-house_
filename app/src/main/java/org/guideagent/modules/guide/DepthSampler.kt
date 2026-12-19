package org.guideagent.modules.guide

import android.media.Image
import com.google.ar.core.Coordinates2d
import com.google.ar.core.Frame
import com.google.ar.core.Pose
import org.guideagent.core.CameraImage
import java.nio.ByteOrder
import kotlin.math.sqrt

data class DepthPoint(val metres: Float, val world: FloatArray)

internal interface MetricDepthSampler {
    val validPoints: Int
    fun point(x: Float, y: Float): DepthPoint?

    fun objectDistance(left: Float, top: Float, right: Float, bottom: Float): Float? {
        val values = mutableListOf<Float>()
        for (ix in 1..3) for (iy in 1..3) {
            val x = left + (right - left) * ix / 4f
            val y = top + (bottom - top) * iy / 4f
            point(x, y)?.let { values += it.metres }
        }
        if (values.size < 3) return null
        return values.sorted()[values.size / 2]
    }
}

/** Metric depth from the current ARCore frame, aligned to its CPU camera image. */
internal class DepthSampler(private val frame: Frame, private val depth: Image, private val cameraImage: CameraImage) : MetricDepthSampler {
    private val intrinsics = frame.camera.imageIntrinsics
    private val dimensions = intrinsics.imageDimensions
    private val focal = intrinsics.focalLength
    private val principal = intrinsics.principalPoint
    private val pose: Pose = frame.camera.pose
    private val plane = depth.planes[0]
    private val buffer = plane.buffer.order(ByteOrder.LITTLE_ENDIAN)
    override var validPoints = 0
        private set

    override fun point(x: Float, y: Float): DepthPoint? {
        val (rawX, rawY) = cameraImage.rawNormalized(x.coerceIn(0f, 0.999f), y.coerceIn(0f, 0.999f))
        val px = rawX * dimensions[0]
        val py = rawY * dimensions[1]
        val uv = FloatArray(2)
        frame.transformCoordinates2d(Coordinates2d.IMAGE_PIXELS, floatArrayOf(px, py),
            Coordinates2d.TEXTURE_NORMALIZED, uv)
        if (uv.any { !it.isFinite() || it < 0f || it >= 1f }) return null
        val dx = (uv[0] * depth.width).toInt()
        val dy = (uv[1] * depth.height).toInt()
        val index = buffer.position() + dy * plane.rowStride + dx * plane.pixelStride
        if (index + 1 >= buffer.limit()) return null
        val z = (buffer.getShort(index).toInt() and 0xffff) / 1000f
        if (z !in 0.15f..8f) return null
        validPoints++
        val cx = (px - principal[0]) / focal[0] * z
        val cy = -(py - principal[1]) / focal[1] * z
        return DepthPoint(sqrt(cx * cx + cy * cy + z * z), pose.transformPoint(floatArrayOf(cx, cy, -z)))
    }

}

