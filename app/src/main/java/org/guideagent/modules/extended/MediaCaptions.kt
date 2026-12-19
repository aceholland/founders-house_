package org.guideagent.modules.extended

internal const val MAX_CAPTION_BYTES = 512_000

internal data class MediaCaption(val startMs: Long, val endMs: Long, val text: String)

private val cueTime = Regex("(\\d{1,3}:)?(\\d{1,2}):(\\d{2})[,.](\\d{3})")
private val tagPattern = Regex("<[^>]{1,120}>")

private fun timeMs(value: String): Long? {
    val match = cueTime.matchEntire(value.trim()) ?: return null
    val hours = match.groupValues[1].trimEnd(':').toLongOrNull() ?: 0
    val minutes = match.groupValues[2].toLong()
    val seconds = match.groupValues[3].toLong()
    val millis = match.groupValues[4].toLong()
    if (minutes >= 60 || seconds >= 60) return null
    return ((hours * 60 + minutes) * 60 + seconds) * 1_000 + millis
}

private fun plainCaption(value: String) = value.replace(tagPattern, "")
    .replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<")
    .replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").trim()

/** Supports UTF-8 SRT and basic WebVTT cue timing. Invalid or oversized cues are rejected. */
internal fun parseMediaCaptions(raw: String): List<MediaCaption>? {
    if (raw.length > MAX_CAPTION_BYTES) return null
    val lines = raw.trimStart('\uFEFF').replace("\r\n", "\n").replace('\r', '\n').split('\n')
    val captions = mutableListOf<MediaCaption>()
    var i = 0
    while (i < lines.size) {
        val line = lines[i].trim()
        if ("-->" !in line) {
            i++
            continue
        }
        val halves = line.split("-->", limit = 2)
        val start = timeMs(halves[0]) ?: return null
        val end = timeMs(halves[1].trim().substringBefore(' ')) ?: return null
        if (end <= start) return null
        i++
        val body = mutableListOf<String>()
        while (i < lines.size && lines[i].isNotBlank() && "-->" !in lines[i]) {
            body += lines[i].trim()
            i++
        }
        val text = plainCaption(body.joinToString("\n"))
        if (text.isEmpty() || text.length > 600 || captions.size >= 5_000) return null
        captions += MediaCaption(start, end, text)
    }
    return captions.sortedBy { it.startMs }.takeIf { it.isNotEmpty() }
}

internal fun captionAt(captions: List<MediaCaption>, positionMs: Long): MediaCaption? =
    captions.lastOrNull { positionMs >= it.startMs && positionMs < it.endMs }

internal fun captionFraction(caption: MediaCaption, positionMs: Long): Float =
    ((positionMs - caption.startMs).toDouble() / (caption.endMs - caption.startMs)).toFloat().coerceIn(0f, 1f)
