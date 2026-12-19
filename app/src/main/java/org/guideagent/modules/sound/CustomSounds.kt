package org.guideagent.modules.sound

import org.guideagent.core.FeedbackEvent
import org.guideagent.core.Haptic
import org.guideagent.core.Priority
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

internal const val SOUND_EXAMPLE_COUNT = 3
internal const val MAX_LEARNED_SOUNDS = 12
internal const val MAX_SOUND_LABEL_LENGTH = 48

/**
 * A compact, gain-independent summary of a YAMNet window. It retains only label
 * weights and coarse frequency-band energies, without time-series samples.
 */
internal class SoundFeature private constructor(
    val scores: Map<String, Float>,
    val spectrum: List<Float>
) {
    fun similarity(other: SoundFeature): Float {
        val semantic = scores.entries.sumOf { (label, weight) ->
            (weight * (other.scores[label] ?: 0f)).toDouble()
        }.toFloat().coerceIn(0f, 1f)
        val acoustic = spectrum.indices.sumOf { index ->
            (spectrum[index] * other.spectrum[index]).toDouble()
        }.toFloat().coerceIn(0f, 1f)
        if (semantic < 0.70f || acoustic < 0.65f) return minOf(semantic, acoustic)
        return 0.65f * semantic + 0.35f * acoustic
    }

    companion object {
        private const val MAX_CLASSES = 24
        private val backgroundLabels = setOf(
            "Silence", "Noise", "Environmental noise", "White noise", "Pink noise",
            "Wind", "Wind noise (microphone)", "Inside, small room",
            "Inside, large room or hall", "Inside, public space",
            "Outside, urban or manmade", "Outside, rural or natural",
            "Speech", "Conversation", "Narration, monologue", "Male speech, man speaking",
            "Female speech, woman speaking", "Child speech, kid speaking",
            "Speech synthesizer", "Whispering"
        )

        fun fromWindow(scores: Map<String, Float>, samples: FloatArray): SoundSample? {
            if (samples.isEmpty()) return null
            val rms = sqrt(samples.sumOf { (it * it).toDouble() } / samples.size).toFloat()
            if (!rms.isFinite() || rms < 0.004f) return null
            val eligible = scores.entries.filter {
                it.key.isNotBlank() && it.key !in backgroundLabels && it.value in 0.008f..1f
            }.sortedByDescending { it.value }
            val peak = eligible.firstOrNull()?.value ?: return null
            if (peak < 0.16f) return null
            val background = backgroundLabels.maxOf { scores[it] ?: 0f }
            if (background > 0.65f && background > peak * 1.5f) return null
            val weights = eligible.take(MAX_CLASSES).filter { it.value >= peak * 0.025f }
                .associate { it.key to it.value }
            val feature = restore(weights, SoundSpectrum.summarize(samples)) ?: return null
            return SoundSample(feature, peak * sqrt(rms))
        }

        /** Validate and renormalize the values read back from private storage. */
        fun restore(scores: Map<String, Float>, spectrum: List<Float>): SoundFeature? {
            if (scores.size !in 1..MAX_CLASSES || scores.any { (label, value) ->
                    label.isBlank() || label.length > 100 || label in backgroundLabels ||
                        value <= 0f || value > 1f || !value.isFinite()
                }) return null
            if (spectrum.size != SoundSpectrum.BANDS ||
                spectrum.any { it !in 0f..1f || !it.isFinite() }) return null
            val scoreNorm = sqrt(scores.values.sumOf { it.toDouble() * it })
            val spectrumNorm = sqrt(spectrum.sumOf { it.toDouble() * it })
            if (scoreNorm <= 0.0 || spectrumNorm <= 0.0) return null
            return SoundFeature(scores.mapValues { (it.value / scoreNorm).toFloat() },
                spectrum.map { (it / spectrumNorm).toFloat() })
        }
    }
}

internal data class SoundSample(val feature: SoundFeature, val strength: Float)

/**
 * A 256-point windowed FFT summarizing the entire clip into broad energy bands.
 * No per-frame spectrum or waveform is retained in the resulting vector.
 */
private object SoundSpectrum {
    private const val SIZE = 256
    const val BANDS = 16
    private val edges = intArrayOf(1, 2, 3, 4, 6, 8, 10, 13, 16, 20, 25, 31, 39, 49, 63, 91, 129)
    private val window = DoubleArray(SIZE) { 0.5 - 0.5 * cos(2 * PI * it / (SIZE - 1)) }
    private val reversed = IntArray(SIZE) { Integer.reverse(it) ushr 24 }
    private val realTwiddle = DoubleArray(SIZE / 2) { cos(-2 * PI * it / SIZE) }
    private val imaginaryTwiddle = DoubleArray(SIZE / 2) { sin(-2 * PI * it / SIZE) }

    fun summarize(samples: FloatArray): List<Float> {
        val real = DoubleArray(SIZE)
        val imaginary = DoubleArray(SIZE)
        val energy = DoubleArray(BANDS)
        for (offset in 0..samples.size - SIZE step SIZE) {
            for (index in 0 until SIZE) real[reversed[index]] = samples[offset + index] * window[index]
            imaginary.fill(0.0)
            var length = 2
            while (length <= SIZE) {
                val half = length / 2
                val stride = SIZE / length
                for (start in 0 until SIZE step length) {
                    for (index in 0 until half) {
                        val left = start + index
                        val right = left + half
                        val w = index * stride
                        val r = real[right] * realTwiddle[w] - imaginary[right] * imaginaryTwiddle[w]
                        val i = real[right] * imaginaryTwiddle[w] + imaginary[right] * realTwiddle[w]
                        real[right] = real[left] - r
                        imaginary[right] = imaginary[left] - i
                        real[left] += r
                        imaginary[left] += i
                    }
                }
                length *= 2
            }
            for (band in energy.indices) {
                for (bin in edges[band] until edges[band + 1]) {
                    energy[band] += real[bin] * real[bin] + imaginary[bin] * imaginary[bin]
                }
            }
        }
        val smoothed = energy.indices.map { index ->
            energy[index] * 0.70 + 0.15 * (energy.getOrElse(index - 1) { 0.0 } +
                energy.getOrElse(index + 1) { 0.0 })
        }
        val total = smoothed.sum()
        if (total <= 0.0 || !total.isFinite()) return List(BANDS) { 0f }
        return smoothed.map { sqrt(it / total).toFloat() }
    }
}

internal data class LearnedSound(
    val id: String,
    val label: String,
    val priority: Priority,
    val examples: List<SoundFeature>
)

internal fun compatibleSoundExample(previous: List<SoundFeature>, current: SoundFeature): Boolean =
    previous.all { it.similarity(current) >= 0.80f }

internal class CustomSoundMatcher(private val sounds: List<LearnedSound>) {
    val hasSounds: Boolean get() = sounds.isNotEmpty()

    data class Match(val sound: LearnedSound, val score: Float)

    fun match(feature: SoundFeature): Match? {
        data class Candidate(val sound: LearnedSound, val best: Float, val support: Float) {
            val score = (best + support) / 2
        }
        val candidates = sounds.mapNotNull { sound ->
            if (sound.examples.size != SOUND_EXAMPLE_COUNT) return@mapNotNull null
            val similarities = sound.examples.map(feature::similarity).sortedDescending()
            Candidate(sound, similarities[0], similarities[1])
        }.sortedByDescending { it.score }
        val winner = candidates.firstOrNull() ?: return null
        if (winner.best < 0.86f || winner.support < 0.80f || winner.score < 0.84f) return null
        val runnerUp = candidates.getOrNull(1)
        if (runnerUp != null && winner.score - runnerUp.score < 0.10f) return null
        return Match(winner.sound, winner.score)
    }
}

/**
 * Confirm a unique match on consecutive overlapping windows, hold it briefly for
 * perception, and apply a per-sound cooldown before notifying again.
 */
internal class CustomSoundAlerts(private val matcher: CustomSoundMatcher) {
    private var candidateId: String? = null
    private var consecutive = 0
    private var lastCandidateMs = 0L
    private var active: LearnedSound? = null
    private var lastSeenMs = 0L
    private val lastNotified = mutableMapOf<String, Long>()
    val hasSounds: Boolean get() = matcher.hasSounds

    fun classify(feature: SoundFeature?, nowMs: Long): List<FeedbackEvent> {
        val match = feature?.let(matcher::match)
        if (match == null) {
            candidateId = null
            consecutive = 0
        } else {
            consecutive = if (candidateId == match.sound.id && nowMs - lastCandidateMs in consecutiveSoundWindowMs)
                (consecutive + 1).coerceAtMost(2) else 1
            candidateId = match.sound.id
            lastCandidateMs = nowMs
        }
        if (active != null && nowMs - lastSeenMs > 1_800) active = null
        if (active != null && active?.id == match?.sound?.id) lastSeenMs = nowMs
        if (match != null && match.sound.id != active?.id && consecutive >= 2 &&
            (lastNotified[match.sound.id]?.let { nowMs - it >= 8_000 } ?: true)) {
            active = match.sound
            lastSeenMs = nowMs
            lastNotified[match.sound.id] = nowMs
        }
        val sound = active ?: return emptyList()
        // A learned alert cannot claim danger or outrank a built-in alert of the same priority.
        val priority = if (sound.priority == Priority.WARNING) Priority.WARNING else Priority.INFO
        val haptic = if (priority == Priority.WARNING) Haptic.NEAR else Haptic.ACTION
        return listOf(FeedbackEvent("custom-sound:${sound.id}", priority,
            "Heard your saved sound ${sound.label}", 0.20f, haptic))
    }
}
