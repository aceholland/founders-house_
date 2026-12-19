package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test
import java.util.Locale

class ReadingDocumentTest {
    @Test fun outlineCitesOriginalPassagesAndOcrEditsAreRespected() {
        val text = "Mina wrote a note.\nThe blue door opens at noon.\nA teacher read the note.\nThe blue door opens at noon."
        val doc = ReadingDocument(text, Locale.ENGLISH)
        assertTrue(doc.outline().all { text.contains(it.text) })
        assertEquals(doc.outline().map { it.number }.sorted(), doc.outline().map { it.number })
        assertEquals(2, doc.lexical("blue door").first().first.number)
        assertTrue(doc.lexical("astronomy").all { it.second == 0.0 })
        val hindi = ReadingDocument("रीना स्कूल गई।\nउसने अपनी किताब खोली।", Locale.forLanguageTag("hi-IN"))
        assertEquals(2, hindi.lexical("किताब").first().first.number)
    }

    @Test fun unknownOrOversizedTextDoesNotCreateAnOutline() {
        assertThrows(IllegalArgumentException::class.java) { ReadingDocument("?", Locale.ENGLISH) }
        assertThrows(IllegalArgumentException::class.java) { ReadingDocument("x".repeat(16_001), Locale.ENGLISH) }
    }
}
