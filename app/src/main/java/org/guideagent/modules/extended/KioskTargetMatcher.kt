package org.guideagent.modules.extended

import java.text.Normalizer
import java.util.Locale

internal sealed interface KioskTarget {
    data class Located(val line: OcrLine, val exact: Boolean) : KioskTarget
    data class Ambiguous(val lines: List<OcrLine>) : KioskTarget
    data object Uncertain : KioskTarget
    data object Missing : KioskTarget
}

/** Locate labels in the most recent OCR frame without assuming that a label is a tappable control. */
internal fun findKioskTarget(query: String, lines: List<OcrLine>): KioskTarget {
    val wanted = normalizedKioskText(query)
    if (wanted.isBlank() || wanted.length > 80) return KioskTarget.Missing
    val matches = lines.filter { line ->
        val value = normalizedKioskText(line.text)
        " $wanted " in " $value "
    }
    if (matches.isEmpty()) return KioskTarget.Missing
    val reliable = matches.filter { it.confidence >= 65f && it.x.isFinite() && it.y.isFinite() &&
        it.x in 0f..1f && it.y in 0f..1f }
    if (reliable.isEmpty()) return KioskTarget.Uncertain
    if (matches.size != 1) return KioskTarget.Ambiguous(matches.take(5))
    val line = reliable.single()
    return KioskTarget.Located(line, normalizedKioskText(line.text) == wanted)
}

private fun normalizedKioskText(text: String): String =
    Normalizer.normalize(text.lowercase(Locale.ROOT), Normalizer.Form.NFC)
        .replace(Regex("""[^\p{L}\p{M}\p{N}]+"""), " ").trim()
