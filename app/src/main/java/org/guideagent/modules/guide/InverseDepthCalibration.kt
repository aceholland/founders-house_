/*
 * Inverse-depth alignment is inspired by Project Guideline depth/depth_align_ransac.cc
 * (Copyright 2023 Google LLC, Apache-2.0). This bounded Kotlin solver fits a scalar
 * affine relationship with robust inlier selection and explicit extrapolation rejection.
 */
package org.guideagent.modules.guide

import kotlin.math.abs
import kotlin.math.max

internal data class DepthAnchor(val prediction: Float, val metres: Float)

internal data class InverseDepthCalibration(
    val scale: Float,
    val shift: Float,
    val minPrediction: Float,
    val maxPrediction: Float,
    val inliers: Int
) {
    fun estimate(prediction: Float): Float? {
        val margin = (maxPrediction - minPrediction) * 0.10f
        if (!prediction.isFinite() || prediction !in minPrediction - margin..maxPrediction + margin) return null
        val inverse = scale * prediction + shift
        if (!inverse.isFinite() || inverse <= 0f) return null
        return (1f / inverse).takeIf { it in 0.25f..6f }
    }

    companion object {
        fun fit(anchors: List<DepthAnchor>): InverseDepthCalibration? {
            val valid = anchors.filter { it.prediction.isFinite() && it.metres.isFinite() && it.metres in 0.30f..8f }
                .sortedBy { it.prediction }
            if (valid.size < 12) return null
            // Sample at most 48 sorted anchors to cover the predicted depth range.
            val samples = if (valid.size <= 48) valid else List(48) { valid[it * (valid.size - 1) / 47] }
            if (samples.last().prediction - samples.first().prediction < 0.025f ||
                samples.maxOf { it.metres } - samples.minOf { it.metres } < 0.65f) return null
            var best = emptyList<DepthAnchor>()
            var bestError = Float.POSITIVE_INFINITY
            for (i in 0 until samples.lastIndex) for (j in i + 1 until samples.size) {
                val first = samples[i]
                val second = samples[j]
                val delta = second.prediction - first.prediction
                if (delta < 0.025f) continue
                val scale = ((1f / second.metres) - (1f / first.metres)) / delta
                if (!scale.isFinite() || scale <= 0f) continue
                val shift = 1f / first.metres - scale * first.prediction
                val inliers = samples.filter { anchor ->
                    val reference = 1f / anchor.metres
                    abs(scale * anchor.prediction + shift - reference) <= max(0.025f, reference * 0.12f)
                }
                val error = inliers.sumOf { abs(scale * it.prediction + shift - 1f / it.metres).toDouble() }.toFloat()
                if (inliers.size > best.size || inliers.size == best.size && error < bestError) {
                    best = inliers
                    bestError = error
                }
            }
            if (best.size < 12 || best.size * 100 < samples.size * 70) return null
            // Refine the consensus fit without depending on OpenCV.
            val meanX = best.map { it.prediction.toDouble() }.average()
            val meanY = best.map { 1.0 / it.metres }.average()
            val variance = best.sumOf { (it.prediction - meanX) * (it.prediction - meanX) }
            if (variance < 1e-6) return null
            val scale = (best.sumOf { (it.prediction - meanX) * (1.0 / it.metres - meanY) } / variance).toFloat()
            val shift = (meanY - scale * meanX).toFloat()
            val min = best.minOf { it.prediction }
            val max = best.maxOf { it.prediction }
            if (!scale.isFinite() || scale <= 0f || !shift.isFinite() ||
                max - min < 0.025f || best.maxOf { it.metres } - best.minOf { it.metres } < 0.65f) return null
            return InverseDepthCalibration(scale, shift, min, max, best.size)
        }
    }
}
