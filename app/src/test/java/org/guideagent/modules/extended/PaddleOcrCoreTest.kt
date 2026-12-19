package org.guideagent.modules.extended

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PaddleOcrCoreTest {
    @Test
    fun detectorAndRecognitionShapesFollowPaddedMobileInputs() {
        assertEquals(OcrImageSize(1024, 512), PaddleOcrCore.detectorSize(1000, 500))
        assertEquals(OcrImageSize(128, 1024), PaddleOcrCore.detectorSize(1, 10000))
        assertEquals(OcrRecognitionSize(320, 96), PaddleOcrCore.recognitionSize(100, 50))
        assertEquals(OcrRecognitionSize(416, 400), PaddleOcrCore.recognitionSize(400, 48))
        assertEquals(OcrRecognitionSize(1600, 1600), PaddleOcrCore.recognitionSize(4000, 48))
    }

    @Test
    fun ctcCollapsesOnlyConsecutiveRepeatsAndPreservesUnicodeTokens() {
        val vocabulary = listOf("a", "कि", " ")
        val sequence = intArrayOf(1, 1, 0, 1, 3, 3, 2, 2, 0)
        val probabilities = FloatArray(sequence.size * 4) { 0.02f }
        sequence.forEachIndexed { step, token -> probabilities[step * 4 + token] = 0.94f }
        val result = PaddleOcrCore.decodeCtc(probabilities, sequence.size, vocabulary)
        assertEquals("aa कि", result.text)
        assertEquals(0.94f, result.confidence, 0.001f)
    }

    @Test
    fun allBlankRecognitionProducesNoTextOrConfidence() {
        val result = PaddleOcrCore.decodeCtc(floatArrayOf(1f, 0f, 0.9f, 0.1f), 2, listOf("a"))
        assertEquals("", result.text)
        assertEquals(0f, result.confidence, 0f)
    }

    @Test(expected = IllegalArgumentException::class)
    fun ctcRejectsMismatchedModelDictionary() {
        PaddleOcrCore.decodeCtc(floatArrayOf(0.4f, 0.3f, 0.3f), 1, listOf("a"))
    }

    @Test
    fun detectorMergesAdjacentTextAndPreservesReadingOrder() {
        val width = 80
        val height = 50
        val probabilities = FloatArray(width * height)
        paint(probabilities, width, 5, 5, 20, 11, 0.9f)
        paint(probabilities, width, 23, 5, 34, 11, 0.8f)
        paint(probabilities, width, 55, 5, 65, 11, 0.9f)
        paint(probabilities, width, 3, 25, 21, 32, 0.9f)
        paint(probabilities, width, 40, 30, 50, 36, 0.4f)
        val detected = PaddleOcrCore.detectLines(probabilities, width, height)
        assertFalse(detected.limited)
        assertEquals(3, detected.boxes.size)
        val first = detected.boxes[0]
        val sameRowRight = detected.boxes[1]
        val secondRow = detected.boxes[2]
        assertTrue(first.left < 5 && first.right > 34)
        assertEquals(0.8f, first.confidence, 0.001f)
        assertTrue(sameRowRight.left > first.right)
        assertTrue(secondRow.top > first.bottom)
        val sourceBox = PaddleOcrCore.scaleBox(first, OcrImageSize(width, height), OcrImageSize(160, 100))
        assertEquals(first.left * 2, sourceBox.left)
        assertEquals(first.right * 2, sourceBox.right)
    }

    @Test
    fun detectorRejectsWeakAndTinyRegionsAndBoundsPageWork() {
        val size = 512
        val probabilities = FloatArray(size * size)
        for (row in 0 until 5) for (col in 0 until 10) {
            paint(probabilities, size, 10 + col * 30, 10 + row * 30, 14 + col * 30, 14 + row * 30, 0.95f)
        }
        probabilities[1] = Float.NaN
        probabilities[2] = 1f
        val detected = PaddleOcrCore.detectLines(probabilities, size, size)
        assertTrue(detected.limited)
        assertEquals(PaddleOcrCore.MAX_LINES, detected.boxes.size)
        assertTrue(detected.boxes.none { it.top < 5 })
        assertTrue(PaddleOcrCore.detectLines(FloatArray(64) { 0.45f }, 8, 8).boxes.isEmpty())
    }

    @Test
    fun advancedLanguageSelectionPreservesPrintedDefaults() {
        assertFalse(PaddleLanguage.required("eng"))
        assertFalse(PaddleLanguage.required("hin"))
        assertTrue(PaddleLanguage.required("tam"))
        assertTrue(PaddleLanguage.required("tel"))
        assertEquals(PaddleLanguage.DEVANAGARI, PaddleLanguage.forLanguage("eng+hin"))
        assertEquals(570, PaddleLanguage.forLanguage("hin").classes)
        assertEquals(438, PaddleLanguage.forLanguage("eng").classes)
    }

    @Test
    fun recognizedSpeechUsesSelectedScriptAndMixedTextChoosesHindiWhenPresent() {
        assertEquals("en-IN", ocrSpeechLanguage("eng", "Hello"))
        assertEquals("hi-IN", ocrSpeechLanguage("hin", "नमस्ते"))
        assertEquals("ta-IN", ocrSpeechLanguage("tam", "வணக்கம்"))
        assertEquals("te-IN", ocrSpeechLanguage("tel", "తెలుగు"))
        assertEquals("en-IN", ocrSpeechLanguage("eng+hin", "English text"))
        assertEquals("hi-IN", ocrSpeechLanguage("eng+hin", "English नमस्ते"))
    }

    private fun paint(values: FloatArray, width: Int, left: Int, top: Int, right: Int, bottom: Int, score: Float) {
        for (y in top until bottom) for (x in left until right) values[y * width + x] = score
    }
}
