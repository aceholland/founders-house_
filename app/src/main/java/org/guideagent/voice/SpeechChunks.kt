package org.guideagent.voice

/** Bound each stream so reading a long document remains responsive and cancellable. */
internal fun speechChunks(text: String, limit: Int = 600): List<String> {
    require(limit >= 2)
    val chunks = mutableListOf<String>()
    var remaining = text.trim()
    while (remaining.length > limit) {
        var end = limit
        if (remaining[end - 1].isHighSurrogate()) end--
        val space = remaining.lastIndexOfAny(charArrayOf(' ', '\n', '\t'), end - 1)
        if (space >= end / 2) end = space
        chunks += remaining.substring(0, end).trim()
        remaining = remaining.substring(end).trimStart()
    }
    if (remaining.isNotEmpty()) chunks += remaining
    return chunks
}
