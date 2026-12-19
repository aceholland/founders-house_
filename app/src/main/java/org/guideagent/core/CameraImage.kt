package org.guideagent.core

import android.graphics.Bitmap
import android.graphics.Matrix
import android.media.Image
import kotlin.math.roundToInt

/** Small RGB working image, created in RAM. No JPEG conversion or recording. */
class CameraImage private constructor(val bitmap: Bitmap, private val rotation: Int) {
    fun rawNormalized(x: Float, y: Float): Pair<Float, Float> = when (rotation) {
        90 -> y to (1f - x)
        180 -> (1f - x) to (1f - y)
        270 -> (1f - y) to x
        else -> x to y
    }

    fun uprightNormalized(rawX: Float, rawY: Float): Pair<Float, Float> = when (rotation) {
        90 -> (1f - rawY) to rawX
        180 -> (1f - rawX) to (1f - rawY)
        270 -> rawY to (1f - rawX)
        else -> rawX to rawY
    }

    companion object {
        fun fromYuv(image: Image, rotation: Int, maxSide: Int = 320): CameraImage {
            val scale = minOf(1f, maxSide.toFloat() / maxOf(image.width, image.height))
            val width = (image.width * scale).roundToInt().coerceAtLeast(1)
            val height = (image.height * scale).roundToInt().coerceAtLeast(1)
            val pixels = IntArray(width * height)
            val planes = image.planes
            val yPlane = planes[0]
            val uPlane = planes[1]
            val vPlane = planes[2]
            val yBuffer = yPlane.buffer
            val uBuffer = uPlane.buffer
            val vBuffer = vPlane.buffer
            for (y in 0 until height) {
                val sy = y * image.height / height
                for (x in 0 until width) {
                    val sx = x * image.width / width
                    val luminance = (yBuffer.get(yBuffer.position() + sy * yPlane.rowStride + sx * yPlane.pixelStride).toInt() and 255) - 16
                    val u = (uBuffer.get(uBuffer.position() + (sy / 2) * uPlane.rowStride + (sx / 2) * uPlane.pixelStride).toInt() and 255) - 128
                    val v = (vBuffer.get(vBuffer.position() + (sy / 2) * vPlane.rowStride + (sx / 2) * vPlane.pixelStride).toInt() and 255) - 128
                    val c = 298 * luminance.coerceAtLeast(0)
                    val r = ((c + 409 * v + 128) shr 8).coerceIn(0, 255)
                    val g = ((c - 100 * u - 208 * v + 128) shr 8).coerceIn(0, 255)
                    val b = ((c + 516 * u + 128) shr 8).coerceIn(0, 255)
                    pixels[y * width + x] = (255 shl 24) or (r shl 16) or (g shl 8) or b
                }
            }
            val raw = Bitmap.createBitmap(pixels, width, height, Bitmap.Config.ARGB_8888)
            val degrees = (rotation + 360) % 360
            if (degrees == 0) return CameraImage(raw, degrees)
            val rotated = Bitmap.createBitmap(raw, 0, 0, width, height, Matrix().apply {
                postRotate(degrees.toFloat())
            }, false)
            if (rotated !== raw) raw.recycle()
            return CameraImage(rotated, degrees)
        }
    }
}

