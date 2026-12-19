package org.guideagent.modules.extended

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.os.SystemClock
import android.view.View
import org.guideagent.modules.sign.SignClip
import org.guideagent.modules.sign.SignFrame
import org.guideagent.modules.sign.SignPoint
import org.guideagent.modules.sign.interpolateSignFrame
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** Renders learned relative landmark depth in a rotatable perspective projection. */
internal class SignSkeletonView(
    context: Context,
    private val bodyColor: Int,
    private val leftColor: Int,
    private val rightColor: Int
) : View(context) {
    private data class Projected(val x: Float, val y: Float)
    private data class Bounds(val minX: Float, val minY: Float, val maxX: Float, val maxY: Float)
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeCap = Paint.Cap.ROUND }
    private val density = resources.displayMetrics.density
    private var clip: SignClip? = null
    private var bounds: Bounds? = null
    private var startMs = 0L
    private var fraction = 0f
    private var yawDegrees = 18f
    private var ended: (() -> Unit)? = null
    private var generation = 0

    fun play(value: SignClip, onEnd: () -> Unit) {
        generation++
        clip = value
        fitClip()
        fraction = 0f
        startMs = SystemClock.uptimeMillis()
        ended = onEnd
        invalidate()
    }

    /** Position a learned clip from an external media clock without starting our own animation. */
    fun showAt(value: SignClip, progress: Float) {
        if (clip !== value || startMs != 0L) {
            stop()
            clip = value
            fitClip()
        }
        fraction = progress.coerceIn(0f, 1f)
        invalidate()
    }

    fun stop() {
        generation++
        startMs = 0
        ended = null
        invalidate()
    }

    fun clear() {
        stop()
        clip = null
        bounds = null
        fraction = 0f
        invalidate()
    }

    fun setViewAngle(degrees: Float) {
        yawDegrees = degrees.coerceIn(-45f, 45f)
        fitClip()
        invalidate()
    }

    private fun project(point: SignPoint): Projected {
        val angle = yawDegrees * PI / 180
        val cosine = cos(angle).toFloat()
        val sine = sin(angle).toFloat()
        val x = cosine * point.x + sine * point.z
        val z = -sine * point.x + cosine * point.z
        val perspective = 1f / (1f + 0.18f * z).coerceIn(0.55f, 1.8f)
        return Projected(x * perspective, point.y * perspective)
    }

    private fun fitClip() {
        val sequence = clip ?: return
        val points = sequence.frames.flatMap { frame ->
            frame.pose.filterNotNull() + frame.left?.worldPoints().orEmpty() +
                frame.right?.worldPoints().orEmpty()
        }.map(::project)
        if (points.isEmpty()) return
        bounds = Bounds(points.minOf { it.x }, points.minOf { it.y },
            points.maxOf { it.x }, points.maxOf { it.y })
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val sequence = clip ?: return
        if (startMs != 0L) fraction = ((SystemClock.uptimeMillis() - startMs).toFloat() /
            sequence.durationMs).coerceIn(0f, 1f)
        val index = fraction * (sequence.frames.size - 1)
        val first = index.toInt()
        val last = minOf(first + 1, sequence.frames.lastIndex)
        val frame = interpolateSignFrame(sequence.frames[first], sequence.frames[last], index - first)
        drawFrame(canvas, frame)
        if (startMs != 0L) {
            if (fraction < 1f) postInvalidateOnAnimation()
            else {
                startMs = 0
                val callback = ended
                val token = generation
                ended = null
                post { if (generation == token) callback?.invoke() }
            }
        }
    }

    private fun drawFrame(canvas: Canvas, frame: SignFrame) {
        val area = bounds ?: return
        val inset = 20 * density
        val scale = minOf((width - 2 * inset).coerceAtLeast(1f) / (area.maxX - area.minX).coerceAtLeast(0.4f),
            (height - 2 * inset).coerceAtLeast(1f) / (area.maxY - area.minY).coerceAtLeast(0.4f))
        val offsetX = width / 2f - (area.minX + area.maxX) * 0.5f * scale
        val offsetY = height / 2f - (area.minY + area.maxY) * 0.5f * scale
        fun position(point: SignPoint): Projected {
            val projected = project(point)
            return Projected(offsetX + projected.x * scale, offsetY + projected.y * scale)
        }
        fun bone(a: SignPoint?, b: SignPoint?, color: Int, thickness: Float) {
            if (a == null || b == null) return
            val left = position(a)
            val right = position(b)
            paint.color = color
            paint.strokeWidth = thickness * density
            canvas.drawLine(left.x, left.y, right.x, right.y, paint)
        }
        fun joint(point: SignPoint, color: Int, radius: Float) {
            val center = position(point)
            paint.color = color
            canvas.drawCircle(center.x, center.y, radius * density, paint)
        }
        BODY_BONES.forEach { (first, second) ->
            bone(frame.posePoint(first), frame.posePoint(second), bodyColor, 2.8f)
        }
        val shoulders = frame.posePoint(11)?.let { left -> frame.posePoint(12)?.let { (left + it) * 0.5f } }
        bone(shoulders, frame.posePoint(0), bodyColor, 2.8f)
        frame.pose.filterNotNull().forEach { joint(it, bodyColor, 3f) }
        bone(frame.posePoint(15), frame.left?.wrist, leftColor, 2f)
        bone(frame.posePoint(16), frame.right?.wrist, rightColor, 2f)
        listOf(frame.left to leftColor, frame.right to rightColor).forEach { (hand, color) ->
            val points = hand?.worldPoints() ?: return@forEach
            HAND_BONES.forEach { (a, b) -> bone(points[a], points[b], color, 2.2f) }
            points.forEach { joint(it, color, 2.5f) }
        }
    }

    override fun onDetachedFromWindow() {
        stop()
        super.onDetachedFromWindow()
    }

    companion object {
        private val BODY_BONES = listOf(7 to 0, 8 to 0, 7 to 8, 11 to 12,
            11 to 13, 13 to 15, 12 to 14, 14 to 16, 11 to 23, 12 to 24, 23 to 24)
        private val HAND_BONES = listOf(0 to 1, 1 to 2, 2 to 3, 3 to 4,
            0 to 5, 5 to 6, 6 to 7, 7 to 8, 5 to 9, 9 to 10, 10 to 11, 11 to 12,
            9 to 13, 13 to 14, 14 to 15, 15 to 16, 13 to 17, 17 to 18, 18 to 19, 19 to 20, 17 to 0)
    }
}
