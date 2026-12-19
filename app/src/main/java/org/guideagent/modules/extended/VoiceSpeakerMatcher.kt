package org.guideagent.modules.extended

import kotlin.math.sqrt

internal data class SpeakerSample(val vector: FloatArray, val voicedFrames: Int) {
    fun erase() = vector.fill(0f)
}

/** Cosine comparison of Vosk's 128-dimensional speaker x-vectors. Thresholds are experimental. */
internal object VoiceSpeakerMatcher {
    const val DIMENSIONS = 128
    const val ENROLLMENT_SAMPLES = 3
    const val MIN_VOICED_FRAMES = 300
    private const val MIN_ENROLLMENT_SIMILARITY = 0.60
    private const val MIN_MATCH_SIMILARITY = 0.72

    fun enroll(samples: List<SpeakerSample>): FloatArray? {
        if (samples.size != ENROLLMENT_SAMPLES) return null
        val vectors = mutableListOf<FloatArray>()
        try {
            for (sample in samples) {
                vectors += usableVector(sample) ?: return null
            }
            for (i in vectors.indices) for (j in 0 until i) {
                if (dot(vectors[i], vectors[j]) < MIN_ENROLLMENT_SIMILARITY) return null
            }
            val sum = FloatArray(DIMENSIONS)
            for (vector in vectors) {
                for (i in vector.indices) sum[i] += vector[i]
            }
            return try { unitVector(sum) } finally { sum.fill(0f) }
        } finally {
            vectors.forEach { it.fill(0f) }
        }
    }

    fun matches(template: FloatArray, sample: SpeakerSample): Boolean {
        val owner = unitVector(template) ?: return false
        val probe = usableVector(sample)
        try {
            return probe != null && dot(owner, probe) >= MIN_MATCH_SIMILARITY
        } finally {
            owner.fill(0f)
            probe?.fill(0f)
        }
    }

    fun isUsable(sample: SpeakerSample): Boolean {
        val vector = usableVector(sample) ?: return false
        vector.fill(0f)
        return true
    }

    internal fun unitVector(values: FloatArray): FloatArray? {
        if (values.size != DIMENSIONS || values.any { !it.isFinite() }) return null
        val length = sqrt(values.sumOf { it.toDouble() * it })
        if (!length.isFinite() || length <= 1e-9) return null
        return FloatArray(DIMENSIONS) { (values[it] / length).toFloat() }
    }

    private fun usableVector(sample: SpeakerSample): FloatArray? =
        if (sample.voicedFrames >= MIN_VOICED_FRAMES) unitVector(sample.vector) else null

    private fun dot(a: FloatArray, b: FloatArray): Double =
        a.indices.sumOf { a[it].toDouble() * b[it] }
}
