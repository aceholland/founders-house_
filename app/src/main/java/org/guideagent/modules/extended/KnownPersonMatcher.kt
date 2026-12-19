package org.guideagent.modules.extended

import kotlin.math.sqrt

internal data class KnownPersonTemplate(val name: String, val enrolledAt: Long, val vector: FloatArray) {
    fun erase() = vector.fill(0f)
}

internal data class KnownPersonInfo(val name: String, val enrolledAt: Long)

/** Conservative experimental matching of enrolled Intel 256-dimensional face embeddings. */
internal object KnownPersonMatcher {
    const val DIMENSIONS = 256
    const val ENROLLMENT_SAMPLES = 3
    const val MAX_PEOPLE = 20
    private const val MIN_ENROLLMENT_SIMILARITY = 0.55
    private const val MIN_MATCH_SIMILARITY = 0.60
    private const val MIN_SEPARATION = 0.12

    fun unitVector(input: FloatArray): FloatArray? {
        if (input.size != DIMENSIONS || input.any { !it.isFinite() }) return null
        val norm = sqrt(input.sumOf { it.toDouble() * it.toDouble() })
        if (!norm.isFinite() || norm < 1e-9) return null
        return FloatArray(input.size) { (input[it] / norm).toFloat() }
    }

    fun enroll(samples: List<FloatArray>): FloatArray? {
        if (samples.size != ENROLLMENT_SAMPLES) return null
        val vectors = mutableListOf<FloatArray>()
        try {
            for (sample in samples) vectors += unitVector(sample) ?: return null
            for (index in vectors.indices) for (other in 0 until index) {
                if (dot(vectors[index], vectors[other]) < MIN_ENROLLMENT_SIMILARITY) return null
            }
            val sum = FloatArray(DIMENSIONS)
            for (vector in vectors) for (index in vector.indices) sum[index] += vector[index]
            return try { unitVector(sum) } finally { sum.fill(0f) }
        } finally {
            vectors.forEach { it.fill(0f) }
        }
    }

    fun possibleMatch(sample: FloatArray, templates: List<KnownPersonTemplate>): KnownPersonInfo? {
        val probe = unitVector(sample) ?: return null
        try {
            val ranked = templates.mapNotNull { template ->
                val known = unitVector(template.vector) ?: return@mapNotNull null
                val score = try { dot(probe, known) } finally { known.fill(0f) }
                template to score
            }.sortedByDescending { it.second }
            val best = ranked.firstOrNull() ?: return null
            val second = ranked.getOrNull(1)
            if (best.second < MIN_MATCH_SIMILARITY ||
                second != null && best.second - second.second < MIN_SEPARATION) return null
            return KnownPersonInfo(best.first.name, best.first.enrolledAt)
        } finally {
            probe.fill(0f)
        }
    }

    private fun dot(first: FloatArray, second: FloatArray): Double =
        first.indices.sumOf { first[it].toDouble() * second[it] }
}
