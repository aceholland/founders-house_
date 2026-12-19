package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test

class RegistrationDraftTest {
    private fun completed(hospital: Boolean = true) = RegistrationDraft(hospital).apply {
        listOf("Example provider", "Example person", "", "", "guide@example.org").forEach { assertNull(advance(it)) }
        assertEquals(RegistrationDraft.Page.REVIEW, page)
    }

    @Test fun requiredFieldsAndInvalidContactsDoNotAdvance() {
        val draft = RegistrationDraft(true)
        assertNull(draft.review())
        assertNull(draft.beginCopy())
        assertNotNull(draft.advance(" "))
        assertNotNull(draft.advance("X".repeat(121)))
        assertNull(draft.advance("उदाहरण क्लिनिक"))
        assertNotNull(draft.advance("नमूना\nपता"))
        assertNull(draft.advance("नमूना"))
        assertNull(draft.advance(""))
        assertNotNull(draft.advance("+12oops345678"))
        assertNull(draft.advance("+91 00000 00000"))
        assertNotNull(draft.advance("person@"))
        assertNull(draft.advance(""))
        assertEquals("नमूना", draft.review()!!.fullName)
        assertEquals("+91 00000 00000", draft.review()!!.phone)
        assertNull(draft.review()!!.email)
    }

    @Test fun editingOneAnswerReturnsToReviewAndKeepsTheOthers() {
        val draft = completed(false)
        assertTrue(draft.review()!!.text.contains("Client or organization: Example provider"))
        val before = draft.revision
        draft.edit(RegistrationField.NAME)
        assertTrue(draft.revision > before)
        assertNull(draft.review())
        assertNull(draft.advance("Revised person"))
        assertEquals("Revised person", draft.review()!!.fullName)
        assertEquals("guide@example.org", draft.review()!!.email)
        draft.edit(RegistrationField.EMAIL)
        draft.back()
        assertEquals("guide@example.org", draft.review()!!.email)
    }

    @Test fun retryAndDuplicateDocumentResultsCannotExportTwice() {
        val draft = completed()
        val first = draft.beginCopy()!!
        assertNull(draft.beginCopy())
        draft.finishCopy(first, false)
        val retry = draft.beginCopy()!!
        assertFalse(draft.startWrite(first))
        assertTrue(draft.startWrite(retry))
        assertFalse(draft.startWrite(retry))
        draft.finishCopy(retry, false)
        assertFalse(draft.copySaved)
        val success = draft.beginCopy()!!
        assertTrue(draft.startWrite(success))
        draft.finishCopy(success, true)
        assertTrue(draft.copySaved)
        assertNull(draft.beginCopy())
        draft.edit(RegistrationField.NAME)
        draft.advance("Example person")
        assertNull(draft.beginCopy())
        draft.edit(RegistrationField.NAME)
        draft.advance("Second example")
        assertNotNull(draft.beginCopy())
    }

    @Test fun cancellationErasesAnswersAndInvalidatesOutstandingPickerToken() {
        val draft = completed()
        val old = draft.beginCopy()!!
        draft.cancel()
        assertFalse(draft.startWrite(old))
        draft.finishCopy(old, true)
        assertEquals(RegistrationDraft.Page.CANCELLED, draft.page)
        assertNull(draft.review())
        assertTrue(RegistrationField.entries.all { draft.answer(it).isEmpty() })
    }

    @Test fun oneInterviewCollectsAnswersAndStopsAtReviewWithoutSaving() {
        val draft = RegistrationDraft(true)
        assertTrue(draft.startInterview())
        assertFalse(draft.startInterview())
        val firstQuestion = draft.revision
        listOf("Fictional clinic", "Example Patient", "Skip.", "plus nine one 00000 00000", "guide at example dot org").forEach {
            assertTrue(draft.interviewing)
            assertNull(draft.acceptSpokenAnswer(draft.revision, it))
        }
        val review = draft.review()!!
        assertEquals("Example Patient", review.fullName)
        assertEquals("+910000000000", review.phone)
        assertEquals("guide@example.org", review.email)
        assertEquals("", draft.answer(RegistrationField.SERVICE))
        assertFalse(draft.interviewing)
        assertFalse(draft.copySaved)
        assertFalse(draft.startInterview())
        draft.acceptSpokenAnswer(firstQuestion, "Replace name")
        assertEquals(review, draft.review())
    }

    @Test fun dictatedContactsIgnoreSentencePunctuationAndStillValidate() {
        val draft = RegistrationDraft(false)
        assertTrue(draft.startInterview())
        for (answer in listOf("Client", "A. Kumar", "Skip", "Plus nine one 00000 00000.", "a.kumar at example dot org।")) {
            assertNull(draft.acceptSpokenAnswer(draft.revision, answer))
        }
        val review = requireNotNull(draft.review())
        assertEquals("+910000000000", review.phone)
        assertEquals("a.kumar@example.org", review.email)
        assertNotNull(RegistrationField.PHONE.problem(spokenValue(RegistrationField.PHONE, "123.")))
        assertNotNull(RegistrationField.EMAIL.problem(spokenValue(RegistrationField.EMAIL, ".")))
        assertNotNull(RegistrationField.PHONE.problem("1234567890."))
    }

    @Test fun voicePauseAndFailedValidationRetainTheCurrentQuestionAndInvalidateOldAnswers() {
        val draft = RegistrationDraft(false)
        draft.startInterview()
        assertNotNull(draft.acceptSpokenAnswer(draft.revision, "skip this question"))
        assertFalse(draft.interviewing)
        draft.startInterview()
        val old = draft.revision
        draft.pauseInterview()
        draft.startInterview()
        draft.acceptSpokenAnswer(old, "Stale client")
        assertEquals("", draft.answer(RegistrationField.ORGANIZATION))
        draft.acceptSpokenAnswer(draft.revision, "Current client")
        assertNotNull(draft.acceptSpokenAnswer(draft.revision, "pause interview"))
        assertEquals(RegistrationField.NAME, draft.field)
        assertEquals("Current client", draft.answer(RegistrationField.ORGANIZATION))
        assertFalse(draft.interviewing)
        draft.startInterview()
        draft.acceptSpokenAnswer(draft.revision, "Example")
        draft.acceptSpokenAnswer(draft.revision, "skip")
        assertNotNull(draft.acceptSpokenAnswer(draft.revision, "invalid phone"))
        assertFalse(draft.interviewing)
        assertEquals(RegistrationField.PHONE, draft.field)
        val interrupted = draft.revision
        draft.cancel()
        draft.acceptSpokenAnswer(interrupted, "1234567890")
        assertTrue(RegistrationField.entries.all { draft.answer(it).isEmpty() })
        assertEquals(RegistrationDraft.Page.CANCELLED, draft.page)
    }
}
