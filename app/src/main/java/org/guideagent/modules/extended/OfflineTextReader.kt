package org.guideagent.modules.extended

import android.content.Context
import android.graphics.Bitmap
import com.googlecode.tesseract.android.TessBaseAPI
import java.io.File
import java.text.Normalizer

internal data class OcrLine(val text: String, val confidence: Float, val x: Float, val y: Float)
internal data class OcrReading(val text: String, val confidence: Int, val lines: List<OcrLine>)

/**
 * Uses the Apache-licensed Tesseract4Android wrapper and tessdata_fast LSTM models.
 * The working bitmap is borrowed from the camera, and no image is written to storage.
 */
internal class OfflineTextReader(private val context: Context) {
    fun read(bitmap: Bitmap, language: String, handwritten: Boolean): OcrReading {
        val path = prepareModels()
        val api = TessBaseAPI()
        try {
            check(api.init(path.absolutePath, language, TessBaseAPI.OEM_LSTM_ONLY)) {
                "The offline text reader could not load its language models."
            }
            api.setPageSegMode(if (handwritten) TessBaseAPI.PageSegMode.PSM_SINGLE_BLOCK
                else TessBaseAPI.PageSegMode.PSM_AUTO)
            api.setImage(bitmap)
            val recognized = api.getUTF8Text().orEmpty().trim()
            val confidence = api.meanConfidence().coerceIn(0, 100)
            val lines = mutableListOf<OcrLine>()
            val iterator = api.getResultIterator()
            if (iterator != null) {
                try {
                    if (recognized.isNotBlank()) {
                        val level = TessBaseAPI.PageIteratorLevel.RIL_TEXTLINE
                        iterator.begin()
                        do {
                            val line = iterator.getUTF8Text(level).orEmpty().trim()
                            val rect = iterator.getBoundingRect(level)
                            if (line.isNotBlank()) {
                                lines.add(OcrLine(line.take(180), iterator.confidence(level),
                                    rect.exactCenterX() / bitmap.width, rect.exactCenterY() / bitmap.height))
                            }
                        } while (lines.size < 20 && iterator.next(level))
                    }
                } finally {
                    iterator.delete()
                }
            }
            return OcrReading(recognized.take(6000), confidence, lines)
        } finally {
            api.recycle()
        }
    }

    private fun prepareModels(): File {
        val root = File(context.filesDir, "ocr")
        val data = File(root, "tessdata")
        check(data.exists() || data.mkdirs()) { "Could not prepare offline OCR models." }
        val models = mapOf("eng.traineddata" to 4_113_088L, "hin.traineddata" to 1_122_751L)
        models.forEach { (name, length) ->
            val target = File(data, name)
            if (target.length() != length) {
                val temporary = File.createTempFile("ocr-", ".tmp", data)
                try {
                    context.assets.open("tessdata/$name").use { input ->
                        temporary.outputStream().use { output -> input.copyTo(output) }
                    }
                    check(temporary.length() == length) { "Incomplete OCR language model." }
                    java.nio.file.Files.move(temporary.toPath(), target.toPath(),
                        java.nio.file.StandardCopyOption.REPLACE_EXISTING)
                } finally {
                    temporary.delete()
                }
            }
        }
        return root
    }
}

internal fun ocrPosition(x: Float, y: Float): String {
    val vertical = when {
        y < 0.33f -> "top"
        y > 0.67f -> "bottom"
        else -> "middle"
    }
    val horizontal = when {
        x < 0.33f -> "left"
        x > 0.67f -> "right"
        else -> "centre"
    }
    return "$vertical $horizontal"
}

/** User-approved text substitutions for repeat OCR errors. No handwriting images or model retraining. */
internal class OcrCorrections(context: Context) {
    private val prefs = context.getSharedPreferences("ocr_corrections", Context.MODE_PRIVATE)

    fun save(from: String, to: String): Boolean {
        val original = clean(from)
        val replacement = clean(to)
        if (original.isBlank() || replacement.isBlank() || original.length > 80 || replacement.length > 80)
            return false
        if (prefs.all.size >= 100 && !prefs.contains(original)) return false
        prefs.edit().putString(original, replacement).apply()
        return true
    }

    fun apply(text: String): String {
        var result = text
        prefs.all.entries.sortedByDescending { it.key.length }.forEach { (from, to) ->
            if (to is String) {
                val pattern = Regex("(?<![\\p{L}\\p{M}\\p{N}])${Regex.escape(from)}(?![\\p{L}\\p{M}\\p{N}])")
                result = pattern.replace(result) { to }
            }
        }
        return result
    }

    fun clear() = prefs.edit().clear().apply()

    private fun clean(value: String) = Normalizer.normalize(value.trim(), Normalizer.Form.NFC)
}
