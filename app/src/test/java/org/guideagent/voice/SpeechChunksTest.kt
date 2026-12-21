package org.guideagent.voice

import org.junit.Assert.*
import org.junit.Test

class SpeechChunksTest {
    @Test fun longTextIsSplitWithoutLosingWords() {
        val text = (1..400).joinToString(" ") { "word$it" }
        val chunks = speechChunks(text)
        assertTrue(chunks.size > 1)
        assertTrue(chunks.all { it.length <= 600 })
        assertEquals(text, chunks.joinToString(" "))
    }

    @Test fun doesNotSplitSurrogatePairsOrLoseLongWords() {
        val text = "a".repeat(599) + "😀" + "b".repeat(602)
        val chunks = speechChunks(text)
        assertTrue(chunks.all { it.length <= 600 })
        assertFalse(chunks.any { it.lastOrNull()?.isHighSurrogate() == true })
        assertEquals(text, chunks.joinToString(""))
        assertEquals(emptyList<String>(), speechChunks("  "))
    }
}
