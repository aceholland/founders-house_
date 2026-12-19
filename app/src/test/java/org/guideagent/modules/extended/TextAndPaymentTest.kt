package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test

class TextAndPaymentTest {
    @Test fun dictatedAmountsPreserveDecimalsAndRejectAmbiguousWordsOrGrouping() {
        assertEquals("12.50", PaymentReview.dictatedAmount("one two point five zero rupees"))
        assertEquals("100000", PaymentReview.dictatedAmount("1,00,000"))
        assertEquals("125.4", PaymentReview.dictatedAmount("125.4 rupees"))
        for (invalid in listOf("one or two", "one hundred", "minus two", "12,5", "0", "1.111", "12 50"))
            assertNull(invalid, PaymentReview.dictatedAmount(invalid))
    }

    @Test fun positionsUseTheObservedRegion() {
        assertEquals("top left", ocrPosition(0.1f, 0.1f))
        assertEquals("middle centre", ocrPosition(0.5f, 0.5f))
        assertEquals("bottom right", ocrPosition(0.9f, 0.9f))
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
