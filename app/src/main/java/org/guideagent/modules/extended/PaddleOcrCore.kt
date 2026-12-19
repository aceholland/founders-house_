package org.guideagent.modules.extended

import kotlin.math.ceil
import kotlin.math.floor

internal enum class PaddleLanguage(val asset: String, val title: String, val classes: Int) {
    ENGLISH("english", "English", 438),
    DEVANAGARI("devanagari", "Hindi/Devanagari", 570),
    TAMIL("tamil", "Tamil", 515),
    TELUGU("telugu", "Telugu", 542);

    companion object {
        fun required(language: String) = language == "tam" || language == "tel"

        fun forLanguage(language: String): PaddleLanguage = when (language) {
            "eng" -> ENGLISH
            "hin", "eng+hin" -> DEVANAGARI
            "tam" -> TAMIL
            "tel" -> TELUGU
            else -> throw IllegalArgumentException("No advanced model is available for this reading language.")
        }
    }
}

internal data class OcrImageSize(val width: Int, val height: Int)
internal data class OcrRecognitionSize(val width: Int, val contentWidth: Int)
internal data class OcrDecodedText(val text: String, val confidence: Float)
internal data class OcrLineBox(
    val left: Int,
    val top: Int,
    val right: Int,
    val bottom: Int,
    val confidence: Float
) {
    val width: Int get() = right - left
    val height: Int get() = bottom - top
}
internal data class OcrDetectedLines(val boxes: List<OcrLineBox>, val limited: Boolean)

/**
 * Preprocessing and CTC decoding follow the Apache-2.0 PaddleOCR PP-OCRv5
 * model configurations and ppocr/postprocess/rec_postprocess.py. The DB
 * probability map uses a bounded axis-aligned component implementation here.
 */
internal object PaddleOcrCore {
    const val RECOGNITION_HEIGHT = 48
    const val MAX_RECOGNITION_WIDTH = 1600
    const val MAX_MAP_SIDE = 1024
    const val MAX_LINES = 40
    private const val DETECTOR_LONG_SIDE = 960
    private const val MAP_THRESHOLD = 0.3f
    private const val BOX_THRESHOLD = 0.6f
    private const val MAX_CANDIDATES = 1000

    fun detectorSize(width: Int, height: Int): OcrImageSize {
        require(width > 0 && height > 0)
        val scale = DETECTOR_LONG_SIDE.toDouble() / maxOf(width, height)
        fun align(length: Int): Int = (ceil(floor(length * scale) / 128.0).toInt() * 128)
            .coerceIn(128, MAX_MAP_SIDE)
        return OcrImageSize(align(width), align(height))
    }

    fun recognitionSize(width: Int, height: Int): OcrRecognitionSize {
        require(width > 0 && height > 0)
        val contentWidth = ceil(RECOGNITION_HEIGHT * width.toDouble() / height).toInt()
            .coerceIn(1, MAX_RECOGNITION_WIDTH)
        val paddedWidth = maxOf(320, (contentWidth + 31) / 32 * 32)
        return OcrRecognitionSize(paddedWidth, contentWidth)
    }

    /** The blank occupies class zero. Every later class maps to one exact Unicode token. */
    fun decodeCtc(probabilities: FloatArray, steps: Int, vocabulary: List<String>): OcrDecodedText {
        val classes = vocabulary.size + 1
        require(steps > 0 && vocabulary.isNotEmpty() && probabilities.size.toLong() == steps.toLong() * classes)
        val text = StringBuilder()
        var previous = 0
        var totalConfidence = 0f
        var tokens = 0
        for (step in 0 until steps) {
            val offset = step * classes
            var best = 0
            var confidence = Float.NEGATIVE_INFINITY
            for (index in 0 until classes) {
                val candidate = probabilities[offset + index]
                if (candidate.isFinite() && candidate > confidence) {
                    best = index
                    confidence = candidate
                }
            }
            require(confidence in 0f..1.001f) { "Unexpected OCR recognition probability." }
            if (best != 0 && best != previous) {
                text.append(vocabulary[best - 1])
                totalConfidence += confidence.coerceAtMost(1f)
                tokens++
            }
            previous = best
        }
        return OcrDecodedText(text.toString().trim(), if (tokens > 0) totalConfidence / tokens else 0f)
    }

    /** Extract high-confidence 8-connected regions from a DB text probability map. */
    fun detectLines(probabilities: FloatArray, width: Int, height: Int): OcrDetectedLines {
        require(width in 1..MAX_MAP_SIDE && height in 1..MAX_MAP_SIDE && probabilities.size == width * height)
        val visited = BooleanArray(probabilities.size)
        val queue = IntArray(probabilities.size)
        val components = mutableListOf<OcrLineBox>()
        for (start in probabilities.indices) {
            if (visited[start] || probabilities[start] !in MAP_THRESHOLD..1.001f) continue
            var head = 0
            var tail = 1
            queue[0] = start
            visited[start] = true
            var left = start % width
            var top = start / width
            var right = left + 1
            var bottom = top + 1
            var score = 0.0
            while (head < tail) {
                val pixel = queue[head++]
                val x = pixel % width
                val y = pixel / width
                left = minOf(left, x)
                top = minOf(top, y)
                right = maxOf(right, x + 1)
                bottom = maxOf(bottom, y + 1)
                score += probabilities[pixel].toDouble()
                for (nearY in maxOf(0, y - 1)..minOf(height - 1, y + 1)) {
                    for (nearX in maxOf(0, x - 1)..minOf(width - 1, x + 1)) {
                        val near = nearY * width + nearX
                        if (!visited[near] && probabilities[near] in MAP_THRESHOLD..1.001f) {
                            visited[near] = true
                            queue[tail++] = near
                        }
                    }
                }
            }
            val mean = (score / tail).toFloat()
            if (right - left >= 3 && bottom - top >= 3 && tail >= 8 && mean >= BOX_THRESHOLD) {
                components.add(OcrLineBox(left, top, right, bottom, mean.coerceAtMost(1f)))
            }
        }
        val bounded = components.sortedByDescending { it.confidence * it.width * it.height }.take(MAX_CANDIDATES)
        val merged = mergeNearby(bounded)
        val ordered = readingOrder(merged)
        return OcrDetectedLines(
            ordered.take(MAX_LINES).map { expand(it, width, height) },
            components.size > MAX_CANDIDATES || ordered.size > MAX_LINES
        )
    }

    fun scaleBox(box: OcrLineBox, mapSize: OcrImageSize, imageSize: OcrImageSize): OcrLineBox {
        require(mapSize.width > 0 && mapSize.height > 0 && imageSize.width > 0 && imageSize.height > 0)
        val scaleX = imageSize.width.toDouble() / mapSize.width
        val scaleY = imageSize.height.toDouble() / mapSize.height
        val left = floor(box.left * scaleX).toInt().coerceIn(0, imageSize.width - 1)
        val top = floor(box.top * scaleY).toInt().coerceIn(0, imageSize.height - 1)
        return OcrLineBox(
            left, top,
            ceil(box.right * scaleX).toInt().coerceIn(left + 1, imageSize.width),
            ceil(box.bottom * scaleY).toInt().coerceIn(top + 1, imageSize.height),
            box.confidence
        )
    }

    private fun sameRow(a: OcrLineBox, b: OcrLineBox): Boolean {
        val overlap = minOf(a.bottom, b.bottom) - maxOf(a.top, b.top)
        val centerDifference = kotlin.math.abs((a.top + a.bottom) - (b.top + b.bottom)) / 2f
        return overlap >= 0.55f * minOf(a.height, b.height) && centerDifference <= 0.6f * maxOf(a.height, b.height)
    }

    private fun mergeNearby(components: List<OcrLineBox>): List<OcrLineBox> {
        val merged = mutableListOf<OcrLineBox>()
        for (component in components.sortedBy { it.left }) {
            val index = merged.indexOfLast { box ->
                val gap = maxOf(0, component.left - box.right)
                sameRow(box, component) && gap <= 0.65f * minOf(box.height, component.height)
            }
            if (index < 0) merged.add(component)
            else {
                val box = merged[index]
                merged[index] = OcrLineBox(
                    minOf(box.left, component.left), minOf(box.top, component.top),
                    maxOf(box.right, component.right), maxOf(box.bottom, component.bottom),
                    minOf(box.confidence, component.confidence)
                )
            }
        }
        return merged
    }

    private fun readingOrder(boxes: List<OcrLineBox>): List<OcrLineBox> {
        val rows = mutableListOf<MutableList<OcrLineBox>>()
        for (box in boxes.sortedBy { it.top + it.bottom }) {
            val row = rows.lastOrNull()?.takeIf { sameRow(it.first(), box) }
            if (row == null) rows.add(mutableListOf(box)) else row.add(box)
        }
        return rows.flatMap { it.sortedBy(OcrLineBox::left) }
    }

    // DB unclip ratio 1.5 is applied to the axis-aligned component rectangle.
    private fun expand(box: OcrLineBox, width: Int, height: Int): OcrLineBox {
        val distance = ceil(box.width.toDouble() * box.height * 1.5 / (2.0 * (box.width + box.height)))
            .toInt().coerceAtLeast(1)
        return OcrLineBox(
            (box.left - distance).coerceAtLeast(0), (box.top - distance).coerceAtLeast(0),
            (box.right + distance).coerceAtMost(width), (box.bottom + distance).coerceAtMost(height),
            box.confidence
        )
    }
}
