package org.guideagent.core

import org.junit.Assert.*
import org.junit.Test

class SpokenChoicesTest {
    @Test fun supportsCombinedNeedsWithoutGuessingFromPartialOrNegatedPhrases() {
        val combined = setOf(AssistanceNeed.VISION, AssistanceNeed.HEARING)
        assertEquals(combined, AssistancePersonalization.spokenChoices("Vision and hearing, please."))
        assertEquals(combined, AssistancePersonalization.spokenChoices("I am deafblind"))
        assertEquals(setOf(AssistanceNeed.MOBILITY), AssistancePersonalization.spokenChoices("Moving"))
        assertTrue(AssistancePersonalization.spokenChoices("not hearing").isEmpty())
        assertTrue(AssistancePersonalization.spokenChoices("I am").isEmpty())
    }
}
