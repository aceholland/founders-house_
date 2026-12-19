package org.guideagent.modules.sound

import org.junit.Assert.*
import org.junit.Test

class NamePhraseTest {
    @Test fun roadWakePhraseRejectsNearRhymesAndWeakWordsInFinalResults() {
        val hark = NamePhrase.from("hark")!!
        for (other in listOf("hawk", "hard", "park", "car", "shark", "harking"))
            assertFalse(hark.matchesConfidentWords(listOf(other to 0.99)))
        assertFalse(hark.matchesConfidentWords(listOf("hark" to 0.74)))
        assertFalse(hark.matchesConfidentWords(listOf("hark" to Double.NaN)))
        assertTrue(hark.matchesConfidentWords(listOf("please" to 0.7, "hark" to 0.92)))
        val name = NamePhrase.from("Mina Rao")!!
        assertFalse(name.matchesConfidentWords(listOf("Mina" to 0.97, "Rao" to 0.52)))
        assertTrue(name.matchesConfidentWords(listOf("Mina" to 0.97, "Rao" to 0.92)))
    }
    @Test fun requiresWholeConsecutiveWordsAndIgnoresCaseAndPunctuation() {
        val phrase = requireNotNull(NamePhrase.from("Ann Marie"))
        assertTrue(phrase.matches("Hey, ANN MARIE! Are you ready?"))
        assertFalse(phrase.matches("Anna Marie is here"))
        assertFalse(phrase.matches("Ann and Marie are here"))
        assertFalse(phrase.matches("Annmarie"))
        assertNull(NamePhrase.from(" !!! "))
    }

    @Test fun unicodeNamesUseNormalizedTokens() {
        assertTrue(requireNotNull(NamePhrase.from("José")).matches("Hello, Jose\u0301."))
        assertTrue(requireNotNull(NamePhrase.from("राम")).matches("हैलो राम!"))
    }

    @Test fun notificationUsesConfidenceWhenAvailableAndSuppressesRepetition() {
        val notifications = NameNotifications(requireNotNull(NamePhrase.from("Sam")))
        assertFalse(notifications.shouldNotify("Sam", 0.30f, 0))
        assertTrue(notifications.shouldNotify("Hey Sam", null, 100))
        assertFalse(notifications.shouldNotify("Sam", 0.90f, 5_000))
        assertFalse(notifications.shouldNotify("Samantha", 0.90f, 10_200))
        assertTrue(notifications.shouldNotify("Sam", -1f, 10_200))
    }
}
