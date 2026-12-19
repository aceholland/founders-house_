package org.guideagent.modules.extended

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.sqrt

internal data class FacePoint(val x: Float, val y: Float)

internal data class FaceAlignment(val a: Float, val b: Float, val tx: Float, val ty: Float) {
    fun map(point: FacePoint) = FacePoint(a * point.x - b * point.y + tx, b * point.x + a * point.y + ty)
    fun inverse(point: FacePoint): FacePoint {
        val denominator = a * a + b * b
        val x = point.x - tx
        val y = point.y - ty
        return FacePoint((a * x + b * y) / denominator, (-b * x + a * y) / denominator)
    }
}

/** Intel's published five-point alignment target, scaled to its 128-pixel RGB input. */
internal object KnownFaceAlignment {
    const val SIDE = 128
    private val reference = listOf(
        FacePoint(0.31556875f * SIDE, 0.4615741f * SIDE),
        FacePoint(0.6826229f * SIDE, 0.4615741f * SIDE),
        FacePoint(0.5002625f * SIDE, 0.6405054f * SIDE),
        FacePoint(0.3494719f * SIDE, 0.8246920f * SIDE),
        FacePoint(0.6534365f * SIDE, 0.8246920f * SIDE)
    )

    /** Least-squares similarity transform for two eyes, nose and two mouth corners. */
    fun estimate(points: List<FacePoint>, imageWidth: Int, imageHeight: Int): FaceAlignment? {
        if (points.size != reference.size || points.any {
                !it.x.isFinite() || !it.y.isFinite() || it.x !in 0f..imageWidth.toFloat() ||
                    it.y !in 0f..imageHeight.toFloat()
            }) return null
        val eyeX = points[1].x - points[0].x
        val eyeY = points[1].y - points[0].y
        val eyeSquared = eyeX * eyeX + eyeY * eyeY
        if (eyeSquared < 42f * 42f || abs(atan2(eyeY, eyeX)) > 0.40f) return null
        val eyesMid = FacePoint((points[0].x + points[1].x) / 2, (points[0].y + points[1].y) / 2)
        val noseX = points[2].x - eyesMid.x
        val noseY = points[2].y - eyesMid.y
        val noseSide = (noseX * eyeX + noseY * eyeY) / eyeSquared
        val noseBelow = (eyeX * noseY - eyeY * noseX) / eyeSquared
        if (abs(noseSide) > 0.22f || noseBelow !in 0.20f..0.86f) return null

        val sourceX = points.map { it.x }.average().toFloat()
        val sourceY = points.map { it.y }.average().toFloat()
        val targetX = reference.map { it.x }.average().toFloat()
        val targetY = reference.map { it.y }.average().toFloat()
        var denominator = 0f
        var numeratorA = 0f
        var numeratorB = 0f
        for (index in points.indices) {
            val sx = points[index].x - sourceX
            val sy = points[index].y - sourceY
            val dx = reference[index].x - targetX
            val dy = reference[index].y - targetY
            denominator += sx * sx + sy * sy
            numeratorA += sx * dx + sy * dy
            numeratorB += sx * dy - sy * dx
        }
        if (denominator <= 0f) return null
        val a = numeratorA / denominator
        val b = numeratorB / denominator
        if (!a.isFinite() || !b.isFinite() || a * a + b * b < 1e-6f) return null
        val alignment = FaceAlignment(a, b, targetX - a * sourceX + b * sourceY,
            targetY - b * sourceX - a * sourceY)
        val meanSquaredError = points.indices.map { index ->
            val mapped = alignment.map(points[index])
            val dx = mapped.x - reference[index].x
            val dy = mapped.y - reference[index].y
            dx * dx + dy * dy
        }.average()
        if (sqrt(meanSquaredError) > 8.0) return null
        val last = (SIDE - 1).toFloat()
        val corners = listOf(FacePoint(0f, 0f), FacePoint(last, 0f), FacePoint(0f, last), FacePoint(last, last))
        if (corners.map(alignment::inverse).any { it.x !in 0f..(imageWidth - 1).toFloat() ||
                it.y !in 0f..(imageHeight - 1).toFloat() }) return null
        return alignment
    }
}
