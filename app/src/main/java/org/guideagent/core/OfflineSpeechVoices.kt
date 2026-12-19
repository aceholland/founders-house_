package org.guideagent.core

import java.util.Locale

/** Prefer the requested locale, then an installed offline voice in the same language. */
internal fun <T> chooseOfflineVoice(
    voices: Iterable<T>,
    language: String,
    localeOf: (T) -> Locale,
    isInstalledOffline: (T) -> Boolean
): T? {
    val requested = Locale.forLanguageTag(language)
    val offline = voices.filter(isInstalledOffline)
    return offline.firstOrNull { localeOf(it) == requested }
        ?: offline.firstOrNull { localeOf(it).language == requested.language }
}

internal fun speechLanguageName(language: String): String =
    Locale.forLanguageTag(language).getDisplayLanguage(Locale.ENGLISH)

/** Keep long OCR pages within Android's per-utterance text limit. */
internal fun speechChunks(text: String, limit: Int): List<String> {
    require(limit >= 2)
    if (text.length <= limit) return listOf(text)
    val chunks = mutableListOf<String>()
    var start = 0
    while (start < text.length) {
        var end = minOf(start + limit, text.length)
        if (end < text.length) {
            val separator = (end - 1 downTo start + limit / 2).firstOrNull { text[it].isWhitespace() }
            if (separator != null) end = separator + 1
            else if (text[end - 1].isHighSurrogate() && text[end].isLowSurrogate()) end--
        }
        chunks.add(text.substring(start, end))
        start = end
    }
    return chunks
}
