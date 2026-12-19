package org.guideagent.modules.sound

import java.text.Normalizer
import java.util.Locale

internal const val MAX_NAME_LENGTH = 60

/** Match a deliberately selected phrase as consecutive complete words. */
internal class NamePhrase private constructor(private val words: List<String>) {
    fun matches(text: String): Boolean {
        val spoken = tokens(text)
        return spoken.windowed(words.size).any { it == words }
    }

    fun matchesConfidentWords(result: List<Pair<String, Double>>): Boolean =
        result.windowed(words.size).any { candidate ->
            candidate.indices.all { i ->
                candidate[i].second in 0.80..1.0 && tokens(candidate[i].first) == listOf(words[i])
            }
        }

    companion object {
        private val wordPattern = Regex("[\\p{L}\\p{M}\\p{N}]+")

        fun from(text: String): NamePhrase? {
            val cleaned = text.trim()
            val words = tokens(cleaned)
            if (cleaned.length > MAX_NAME_LENGTH || words.none { word -> word.any(Char::isLetterOrDigit) }) return null
            return NamePhrase(words)
        }

        private fun tokens(text: String): List<String> = wordPattern.findAll(
            Normalizer.normalize(text, Normalizer.Form.NFKC).lowercase(Locale.ROOT)
        ).map { it.value }.toList()
    }
}

internal class NameNotifications(private val phrase: NamePhrase) {
    private var lastAlertMs: Long? = null

    fun shouldNotify(transcript: String, confidence: Float?, nowMs: Long): Boolean {
        // Some recognition services do not expose confidence scores.
        if (confidence != null && confidence in 0f..1f && confidence < 0.50f) return false
        if (!phrase.matches(transcript)) return false
        if (lastAlertMs?.let { nowMs - it < 10_000 } == true) return false
        lastAlertMs = nowMs
        return true
    }
}
