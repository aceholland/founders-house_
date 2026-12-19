package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test

class KioskWorkflowTest {
    private fun line(s: String, score: Float = 95f) = OcrLine(s, score, 0.75f, 0.25f)

    @Test fun chooseWholeTaskLabelWithoutMatchingACancelControl() {
        val target = line("Check-in")
        assertEquals(KioskTarget.Located(target, true),
            findKioskEntry(KioskGoal.HOSPITAL, listOf(line("Cancel check-in"), target)))
        assertEquals(KioskTarget.Missing, findKioskEntry(KioskGoal.PAYMENT, listOf(line("Cancel payment"))))
        val hindi = line("पंजीकरण")
        assertEquals(KioskTarget.Located(hindi, true), findKioskEntry(KioskGoal.CLIENT, listOf(hindi)))
    }

    @Test fun multipleDistinctActionsOrLowConfidenceDoNotChooseAKioskControl() {
        assertTrue(findKioskEntry(KioskGoal.HOSPITAL, listOf(line("New patient"), line("Check in"))) is KioskTarget.Ambiguous)
        assertEquals(KioskTarget.Uncertain, findKioskEntry(KioskGoal.PAYMENT, listOf(line("Pay now", 42f))))
    }

    private val identity = listOf(line("UPI ID: demo@example"), line("Payee name: Fictional Clinic"))

    @Test fun prepareReviewOnlyFromOneConsistentSetOfLabelledDetails() {
        assertEquals(PaymentReview("demo@example", "Fictional Clinic", "30.00"),
            paymentFromKiosk(identity + line("Amount due: ₹30")))
        assertNull(paymentFromKiosk(identity + line("Amount: USD 30")))
        assertNull(paymentFromKiosk(identity + line("Amount: 30")))
        assertNull(paymentFromKiosk(identity + line("Total: INR 30") + line("Amount payable: INR 35")))
    }

    @Test fun inconsistentIncompleteAndLowConfidenceIdentityRequiresManualReview() {
        val full = identity + line("Total: Rs. 30")
        assertNull(paymentFromKiosk(full + line("VPA: another@example")))
        assertNull(paymentFromKiosk(full + line("Recipient name: Different", 45f)))
        assertNull(paymentFromKiosk(listOf(line("demo@example"), line("Total: ₹30"))))
        assertNull(paymentFromKiosk(identity + line("Amount: ₹0.00")))
        assertNull(paymentFromKiosk(identity + line("Amount: ₹30", 51f)))
    }
}
