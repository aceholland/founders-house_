/*
 * Shoulder-centred body coordinates, wrist-centred hand shapes, selected upper
 * body points and temporal resampling adapted from ISLKit features.py,
 * https://github.com/jbrathwa/islkit (commit 6acf88922ff3708aeb6c1fbeadfdc44cb52d788f).
 * Changes: Kotlin, anatomical wrist association, aspect-corrected image geometry,
 * nullable presence masks, camera timestamps, template matching and playback.
 *
 * MIT License
 * Copyright (c) 2026 Jayraj
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
package org.guideagent.modules.sign

import java.text.Normalizer
import java.util.Locale
import kotlin.math.sqrt

internal const val SIGN_FRAME_COUNT = 32
internal const val SIGN_MIN_EXAMPLES = 2
internal const val SIGN_MAX_EXAMPLES = 3
internal const val SIGN_MAX_PHRASES = 50
internal const val SIGN_MAX_LABEL = 80
internal const val SIGN_HAND_JOINTS = 21
internal val SIGN_POSE_POINTS = listOf(0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24)

internal data class SignPoint(val x: Float, val y: Float, val z: Float) {
    operator fun plus(other: SignPoint) = SignPoint(x + other.x, y + other.y, z + other.z)
    operator fun minus(other: SignPoint) = SignPoint(x - other.x, y - other.y, z - other.z)
    operator fun times(factor: Float) = SignPoint(x * factor, y * factor, z * factor)
    operator fun div(divisor: Float) = this * (1f / divisor)
    fun squaredDistance(other: SignPoint): Float {
        val dx = x - other.x
        val dy = y - other.y
        val dz = z - other.z
        return dx * dx + dy * dy + dz * dz
    }
    fun imageDistance(other: SignPoint): Float {
        val dx = x - other.x
        val dy = y - other.y
        return sqrt(dx * dx + dy * dy)
    }
    fun valid(limit: Float = 6f) = x in -limit..limit && y in -limit..limit && z in -limit..limit
}

internal data class ObservedSignPoint(val point: SignPoint, val visibility: Float)
internal data class SignHand(val wrist: SignPoint, val palmScale: Float, val shape: List<SignPoint>) {
    fun valid() = wrist.valid() && palmScale in 0.02f..1.5f &&
        shape.size == SIGN_HAND_JOINTS && shape.all { it.valid() }
    fun worldPoints() = shape.map { wrist + it * palmScale }
}
internal data class SignFrame(val left: SignHand?, val right: SignHand?, val pose: List<SignPoint?>) {
    fun valid() = (left != null || right != null) && left?.valid() != false && right?.valid() != false &&
        pose.size == SIGN_POSE_POINTS.size && pose.all { it?.valid() != false } &&
        posePoint(11) != null && posePoint(12) != null
    fun posePoint(index: Int): SignPoint? = pose.getOrNull(SIGN_POSE_POINTS.indexOf(index))
}
internal data class TimedSignFrame(val timeMs: Long, val frame: SignFrame?)
internal data class SignClip(val frames: List<SignFrame>, val durationMs: Int) {
    fun valid() = frames.size == SIGN_FRAME_COUNT && durationMs in 600..5_000 && frames.all { it.valid() }
}

/** The camera adapter supplies aspect-corrected x/y and model-relative z. */
internal fun normalizeSignFrame(pose: List<ObservedSignPoint>, hands: List<List<SignPoint>>): SignFrame? {
    if (pose.size < 25) return null
    fun visible(index: Int, minimum: Float = 0.4f) = pose[index].takeIf {
        it.visibility >= minimum && it.point.valid()
    }?.point
    val leftShoulder = visible(11, 0.55f) ?: return null
    val rightShoulder = visible(12, 0.55f) ?: return null
    val origin = (leftShoulder + rightShoulder) * 0.5f
    val bodyScale = sqrt(leftShoulder.squaredDistance(rightShoulder))
    if (bodyScale !in 0.08f..1.5f) return null

    val available = hands.filter { it.size == SIGN_HAND_JOINTS && it.all { point -> point.valid() } }.take(2)
    if (available.isEmpty()) return null
    val leftWrist = pose[15].point.takeIf { it.valid() } ?: return null
    val rightWrist = pose[16].point.takeIf { it.valid() } ?: return null
    if (maxOf(pose[15].visibility, pose[16].visibility) < 0.25f) return null

    // Assign by proximity to anatomical pose wrists rather than camera handedness order.
    val first = available[0]
    val second = available.getOrNull(1)
    val firstIsLeft = if (second == null) first[0].imageDistance(leftWrist) <= first[0].imageDistance(rightWrist)
        else first[0].imageDistance(leftWrist) + second[0].imageDistance(rightWrist) <=
            first[0].imageDistance(rightWrist) + second[0].imageDistance(leftWrist)
    val leftRaw = if (firstIsLeft) first else second
    val rightRaw = if (firstIsLeft) second else first

    fun hand(raw: List<SignPoint>?, bodyWrist: SignPoint): SignHand? {
        if (raw == null || raw[0].imageDistance(bodyWrist) > bodyScale * 0.65f) return null
        val scale = sqrt(raw[9].squaredDistance(raw[0]))
        if (scale < 0.012f) return null
        val wrist = SignPoint(raw[0].x, raw[0].y, bodyWrist.z)
        return SignHand((wrist - origin) / bodyScale, scale / bodyScale,
            raw.map { (it - raw[0]) / scale }).takeIf { it.valid() }
    }
    val left = hand(leftRaw, leftWrist)
    val right = hand(rightRaw, rightWrist)
    if (left == null && right == null) return null
    val body = SIGN_POSE_POINTS.map { index ->
        visible(index)?.let { (it - origin) / bodyScale }?.takeIf { it.valid() }
    }
    return SignFrame(left, right, body).takeIf { it.valid() }
}

internal fun interpolateSignFrame(a: SignFrame, b: SignFrame, fraction: Float): SignFrame {
    fun point(first: SignPoint, second: SignPoint) = first + (second - first) * fraction
    fun optionalPoint(first: SignPoint?, second: SignPoint?): SignPoint? =
        if (first != null && second != null) point(first, second) else if (fraction < 0.5f) first else second
    fun hand(first: SignHand?, second: SignHand?): SignHand? {
        if (first == null || second == null) return if (fraction < 0.5f) first else second
        return SignHand(point(first.wrist, second.wrist),
            first.palmScale + (second.palmScale - first.palmScale) * fraction,
            first.shape.indices.map { point(first.shape[it], second.shape[it]) })
    }
    return SignFrame(hand(a.left, b.left), hand(a.right, b.right),
        a.pose.indices.map { optionalPoint(a.pose[it], b.pose[it]) })
}

/** Reject incomplete captures and resample actual camera timestamps into a bounded sequence. */
internal fun makeSignClip(capture: List<TimedSignFrame>): SignClip? {
    val usable = capture.filter { it.frame?.valid() == true }
    if (usable.size < 7 || usable.size * 100 < capture.size * 55) return null
    val duration = usable.last().timeMs - usable.first().timeMs
    if (duration !in 600L..5_000L ||
        usable.zipWithNext().any { (a, b) -> b.timeMs <= a.timeMs || b.timeMs - a.timeMs > 750 }) return null
    var right = 1
    val frames = List(SIGN_FRAME_COUNT) { index ->
        val elapsed = duration.toDouble() * index / (SIGN_FRAME_COUNT - 1)
        val target = usable.first().timeMs + elapsed
        while (right < usable.lastIndex && usable[right].timeMs < target) right++
        val a = usable[right - 1]
        val b = usable[right]
        val fraction = ((target - a.timeMs) / (b.timeMs - a.timeMs)).toFloat().coerceIn(0f, 1f)
        interpolateSignFrame(a.frame!!, b.frame!!, fraction)
    }
    return SignClip(frames, duration.toInt()).takeIf { it.valid() }
}

private fun signFrameDistance(a: SignFrame, b: SignFrame): Float {
    fun handDistance(first: SignHand?, second: SignHand?): Float? {
        if (first == null && second == null) return null
        if (first == null || second == null) return 1.0f
        var shapeSquared = 0f
        for (index in first.shape.indices) shapeSquared += first.shape[index].squaredDistance(second.shape[index])
        return 0.60f * sqrt(shapeSquared / SIGN_HAND_JOINTS) +
            0.40f * sqrt(first.wrist.squaredDistance(second.wrist))
    }
    val left = handDistance(a.left, b.left)
    val right = handDistance(a.right, b.right)
    val hand = if (left != null && right != null) (left + right) * 0.5f else left ?: right ?: 1f
    var bodySquared = 0f
    var sharedBody = 0
    for (index in a.pose.indices) {
        val first = a.pose[index] ?: continue
        val second = b.pose[index] ?: continue
        bodySquared += first.squaredDistance(second)
        sharedBody++
    }
    val body = sqrt(bodySquared / sharedBody.coerceAtLeast(1))
    return 0.85f * hand + 0.15f * body
}

/** Banded dynamic time warping permits modest signing-speed variation. */
internal fun signClipDistance(first: SignClip, second: SignClip): Float {
    if (!first.valid() || !second.valid()) return Float.POSITIVE_INFINITY
    val size = SIGN_FRAME_COUNT
    var previous = FloatArray(size + 1) { Float.POSITIVE_INFINITY }
    var current = FloatArray(size + 1)
    previous[0] = 0f
    for (i in 1..size) {
        current.fill(Float.POSITIVE_INFINITY)
        for (j in maxOf(1, i - 6)..minOf(size, i + 6)) {
            current[j] = signFrameDistance(first.frames[i - 1], second.frames[j - 1]) +
                minOf(previous[j], current[j - 1], previous[j - 1])
        }
        val swap = previous
        previous = current
        current = swap
    }
    return previous[size] / size
}

internal fun compatibleSignExample(previous: List<SignClip>, current: SignClip): Boolean =
    previous.all { signClipDistance(it, current) <= 0.26f }

internal data class LearnedSign(val id: Long, val label: String, val examples: List<SignClip>)
internal data class SignMatch(val sign: LearnedSign, val distance: Float)

internal data class LearnedSignCandidate(val sign: LearnedSign, val best: Float, val support: Float) {
    val distance = (best + support) * 0.5f
}

internal fun rankLearnedSigns(clip: SignClip, signs: List<LearnedSign>): List<LearnedSignCandidate> {
    if (!clip.valid()) return emptyList()
    return signs.mapNotNull { sign ->
        if (sign.examples.size !in SIGN_MIN_EXAMPLES..SIGN_MAX_EXAMPLES) return@mapNotNull null
        val distances = sign.examples.map { signClipDistance(clip, it) }.sorted()
        LearnedSignCandidate(sign, distances[0], distances[1])
    }.sortedBy { it.distance }
}

internal fun acceptLearnedSign(ranked: List<LearnedSignCandidate>): SignMatch? {
    val winner = ranked.firstOrNull() ?: return null
    if (winner.best > 0.20f || winner.support > 0.28f || winner.distance > 0.23f) return null
    val runner = ranked.getOrNull(1)
    if (runner != null && runner.distance - winner.distance < 0.075f) return null
    return SignMatch(winner.sign, winner.distance)
}

internal fun matchLearnedSign(clip: SignClip, signs: List<LearnedSign>): SignMatch? =
    acceptLearnedSign(rankLearnedSigns(clip, signs))

internal fun signLabelKey(label: String): String = Normalizer.normalize(label, Normalizer.Form.NFKC)
    .trim().trimEnd('.', '!', '?', '।').trimEnd()
    .replace(Regex("\\s+"), " ").lowercase(Locale.ROOT)

internal fun validSignLabel(label: String) =
    label.trim().length in 1..SIGN_MAX_LABEL && signLabelKey(label).any { it.isLetterOrDigit() }
