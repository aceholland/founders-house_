package org.guideagent.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

class OfflineSpeechVoicesTest {
    private data class Voice(val tag: String, val installed: Boolean, val requiresNetwork: Boolean)

    private fun choose(voices: List<Voice>, language: String): Voice? = chooseOfflineVoice(
        voices, language, { Locale.forLanguageTag(it.tag) }, { it.installed && !it.requiresNetwork }
    )

    @Test
    fun exactInstalledOfflineVoicePreferred() {
        val regional = Voice("ta-LK", true, false)
        val online = Voice("ta-IN", true, true)
        val missing = Voice("ta-IN", false, false)
        val exact = Voice("ta-IN", true, false)
        assertEquals(exact, choose(listOf(regional, online, missing, exact), "ta-IN"))
    }

    @Test
    fun fallbackStaysInRequestedLanguageAndNeverUsesNetworkOrMissingVoice() {
        val english = Voice("en-IN", true, false)
        val online = Voice("te-IN", true, true)
        val missing = Voice("te-IN", false, false)
        val regional = Voice("te", true, false)
        assertNull(choose(listOf(english, online, missing), "te-IN"))
        assertEquals(regional, choose(listOf(english, online, regional), "te-IN"))
        assertEquals("Telugu", speechLanguageName("te-IN"))
    }

    @Test
    fun longOCRSpeechPreservesTextAndSurrogatePairsAcrossQueueChunks() {
        val text = "abcd😀 नमस्ते வணக்கம் ప్రపంచం"
        val chunks = speechChunks(text, 5)
        assertEquals(text, chunks.joinToString(""))
        assertTrue(chunks.all { it.length <= 5 && !it.first().isLowSurrogate() && !it.last().isHighSurrogate() })
        assertEquals(listOf("Read ", "all text"), speechChunks("Read all text", 8))
    }
}
