package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test

class TextAndPaymentTest {
    @Test fun positionsUseTheObservedRegion() {
        assertEquals("top left", ocrPosition(0.1f, 0.1f))
        assertEquals("middle centre", ocrPosition(0.5f, 0.5f))
        assertEquals("bottom right", ocrPosition(0.9f, 0.9f))
    }

    @Test fun dictatedPaymentFieldsPreserveIdentifierDotsAndDecimalAmounts() {
        assertEquals("test.person@bank", PaymentReview.dictatedAddress("Test dot Person at bank."))
        assertEquals("12.30", PaymentReview.dictatedAmount("12.30 rupees."))
        assertEquals("100000", PaymentReview.dictatedAmount("1,00,000 rupees."))
        assertNull(PaymentReview.dictatedAmount("12,30."))
        assertNull(PaymentReview.dictatedAmount("12.303."))
        assertNull(PaymentReview.dictatedAmount("10 or 100."))
    }

    @Test fun paymentReviewPreservesExactRecipientAndDecimalAmount() {
        assertEquals(PaymentReview("person@bank", "Test Recipient", "12.30"),
            PaymentReview.parse("person@bank", "Test Recipient", "12.3"))
        assertNull(PaymentReview.parse("person@bank&am=999", "Test", "12.3"))
        assertNull(PaymentReview.parse("person@bank", "Test", "0"))
        assertNull(PaymentReview.parse("person@bank", "Test", "1.234"))
        assertNull(PaymentReview.parse("person@bank", "Test\nName", "15"))
        assertNull(PaymentReview.parse("person@bank", "Test", "five"))
    }
}
