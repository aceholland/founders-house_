package org.guideagent.modules.extended

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtLoggingLevel
import ai.onnxruntime.OrtSession
import android.content.Context
import android.graphics.Bitmap
import java.nio.FloatBuffer
import java.util.concurrent.CancellationException
import kotlin.math.roundToInt

/** Runs the pinned PP-OCRv5 mobile detector and script recognizers entirely on-device. */
internal class PaddleOcrReader(private val context: Context) {
    private val environment by lazy { OrtEnvironment.getEnvironment() }

    fun read(
        bitmap: Bitmap,
        language: PaddleLanguage,
        singleLine: Boolean,
        isCurrent: () -> Boolean
    ): OcrReading {
        val engine = "PaddleOCR ${language.title}"
        ensureCurrent(isCurrent)
        val detected = if (singleLine) {
            OcrDetectedLines(listOf(OcrLineBox(0, 0, bitmap.width, bitmap.height, 1f)), false)
        } else detect(bitmap)
        if (detected.boxes.isEmpty()) {
            return OcrReading("", 0, emptyList(), engine,
                "No text lines detected. Try a closer capture or select Single isolated line and aim at one horizontal line.")
        }
        ensureCurrent(isCurrent)
        val vocabulary = context.assets.open("paddleocr/${language.asset}.vocab").bufferedReader(Charsets.UTF_8).use {
            it.readLines()
        }
        check(vocabulary.size + 1 == language.classes && vocabulary.last() == " ") {
            "The offline recognition dictionary does not match its model."
        }
        val lines = mutableListOf<OcrLine>()
        val text = mutableListOf<String>()
        var totalConfidence = 0.0
        var characterCount = 0
        withSession(language.asset) { session ->
            for (box in detected.boxes) {
                ensureCurrent(isCurrent)
                val crop = Bitmap.createBitmap(bitmap, box.left, box.top, box.width, box.height)
                val recognized = try { recognize(crop, session, vocabulary) }
                finally { if (crop !== bitmap) crop.recycle() }
                if (recognized.text.isBlank()) continue
                val confidence = minOf(box.confidence, recognized.confidence) * 100f
                val count = recognized.text.codePointCount(0, recognized.text.length)
                characterCount += count
                totalConfidence += count * confidence.toDouble()
                text.add(recognized.text)
                lines.add(OcrLine(
                    recognized.text.take(180), confidence,
                    (box.left + box.right) / (2f * bitmap.width),
                    (box.top + box.bottom) / (2f * bitmap.height)
                ))
            }
        }
        val fullText = text.joinToString("\n")
        val note = when {
            fullText.isBlank() -> "Text regions were found, but no line was recognized. Check the reading language and try a closer image."
            detected.limited || fullText.length > 6000 -> "The capture reached the reading limit. Capture the remaining text in smaller sections."
            else -> null
        }
        val confidence = if (characterCount > 0) (totalConfidence / characterCount).roundToInt().coerceIn(0, 100) else 0
        return OcrReading(fullText.take(6000), confidence, lines, engine, note)
    }

    private fun detect(bitmap: Bitmap): OcrDetectedLines {
        val size = PaddleOcrCore.detectorSize(bitmap.width, bitmap.height)
        val input = detectorInput(bitmap, size)
        val imageSize = OcrImageSize(bitmap.width, bitmap.height)
        return withSession("detector") { session ->
            runTensor(session, input, longArrayOf(1, 3, size.height.toLong(), size.width.toLong())) { shape, buffer ->
                check(shape.size == 4 && shape[0] == 1L && shape[1] == 1L &&
                    shape[2] in 1L..PaddleOcrCore.MAX_MAP_SIDE.toLong() &&
                    shape[3] in 1L..PaddleOcrCore.MAX_MAP_SIDE.toLong()) { "Unexpected OCR detector output." }
                val mapSize = OcrImageSize(shape[3].toInt(), shape[2].toInt())
                val probabilities = readFloats(buffer, mapSize.width * mapSize.height)
                val detection = PaddleOcrCore.detectLines(probabilities, mapSize.width, mapSize.height)
                detection.copy(boxes = detection.boxes.map { PaddleOcrCore.scaleBox(it, mapSize, imageSize) })
            }
        }
    }

    private fun recognize(bitmap: Bitmap, session: OrtSession, vocabulary: List<String>): OcrDecodedText {
        val size = PaddleOcrCore.recognitionSize(bitmap.width, bitmap.height)
        val input = recognitionInput(bitmap, size)
        return runTensor(session, input, longArrayOf(1, 3, PaddleOcrCore.RECOGNITION_HEIGHT.toLong(), size.width.toLong())) { shape, buffer ->
            check(shape.size == 3 && shape[0] == 1L && shape[1] in 1L..4096L &&
                shape[2] == vocabulary.size.toLong() + 1L) { "Unexpected OCR recognition output." }
            val steps = shape[1].toInt()
            val probabilities = readFloats(buffer, steps * (vocabulary.size + 1))
            PaddleOcrCore.decodeCtc(probabilities, steps, vocabulary)
        }
    }

    // The detector is BGR, CHW, scaled by 1/255 with its YAML mean/std in BGR order.
    private fun detectorInput(bitmap: Bitmap, size: OcrImageSize): FloatArray {
        val pixels = resizedPixels(bitmap, size.width, size.height)
        val plane = pixels.size
        return FloatArray(plane * 3).apply {
            for (index in pixels.indices) {
                val pixel = pixels[index]
                this[index] = (channel(pixel, 0) / 255f - 0.485f) / 0.229f
                this[plane + index] = (channel(pixel, 8) / 255f - 0.456f) / 0.224f
                this[plane * 2 + index] = (channel(pixel, 16) / 255f - 0.406f) / 0.225f
            }
        }
    }

    // PP-OCRv5 recognition resizes to height 48, preserves aspect and zero-pads the normalized tensor.
    private fun recognitionInput(bitmap: Bitmap, size: OcrRecognitionSize): FloatArray {
        val height = PaddleOcrCore.RECOGNITION_HEIGHT
        val pixels = resizedPixels(bitmap, size.contentWidth, height)
        val plane = size.width * height
        return FloatArray(plane * 3).apply {
            for (row in 0 until height) {
                for (col in 0 until size.contentWidth) {
                    val pixel = pixels[row * size.contentWidth + col]
                    val index = row * size.width + col
                    this[index] = channel(pixel, 0) / 127.5f - 1f
                    this[plane + index] = channel(pixel, 8) / 127.5f - 1f
                    this[plane * 2 + index] = channel(pixel, 16) / 127.5f - 1f
                }
            }
        }
    }

    private fun resizedPixels(bitmap: Bitmap, width: Int, height: Int): IntArray {
        val resized = Bitmap.createScaledBitmap(bitmap, width, height, true)
        try {
            return IntArray(width * height).apply { resized.getPixels(this, 0, width, 0, 0, width, height) }
        } finally {
            if (resized !== bitmap) resized.recycle()
        }
    }

    private fun channel(pixel: Int, shift: Int): Float {
        val value = (pixel ushr shift and 255).toFloat()
        val alpha = pixel ushr 24
        return if (alpha == 255) value else (value * alpha + 255f * (255 - alpha)) / 255f
    }

    private fun <T> withSession(asset: String, action: (OrtSession) -> T): T {
        val model = context.assets.open("paddleocr/$asset.onnx").use { it.readBytes() }
        val runtime = environment
        return OrtSession.SessionOptions().use { options ->
            options.setIntraOpNumThreads(2)
            options.setInterOpNumThreads(1)
            options.setMemoryPatternOptimization(false)
            options.setSessionLogLevel(OrtLoggingLevel.ORT_LOGGING_LEVEL_ERROR)
            runtime.createSession(model, options).use { session ->
                check(session.inputNames == setOf("x") && session.outputNames == setOf("fetch_name_0")) {
                    "The offline OCR model has unexpected inputs or outputs."
                }
                action(session)
            }
        }
    }

    private fun <T> runTensor(
        session: OrtSession,
        input: FloatArray,
        shape: LongArray,
        action: (LongArray, FloatBuffer) -> T
    ): T = OnnxTensor.createTensor(environment, FloatBuffer.wrap(input), shape).use { tensor ->
        session.run(mapOf("x" to tensor)).use { output ->
            val result = output[0] as? OnnxTensor ?: error("The offline OCR model returned no tensor.")
            val buffer = result.floatBuffer ?: error("The offline OCR model returned an unexpected tensor type.")
            action(result.info.shape, buffer)
        }
    }

    private fun readFloats(buffer: FloatBuffer, size: Int): FloatArray {
        check(buffer.remaining() == size) { "The offline OCR tensor length is incorrect." }
        return FloatArray(size).apply { buffer.get(this) }
    }

    private fun ensureCurrent(isCurrent: () -> Boolean) {
        if (!isCurrent()) throw CancellationException("Reading cancelled.")
    }
}
