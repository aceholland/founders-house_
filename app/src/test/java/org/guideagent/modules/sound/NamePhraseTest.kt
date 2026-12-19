package org.guideagent.modules.sound

import org.junit.Assert.*
import org.junit.Test

class NamePhraseTest {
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
