package org.guideagent.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TrustedContactTest {
    @Test fun normalizesReadablePhoneNumbersForSafeSystemHandoff() {
        assertEquals(TrustedContact("Sample contact", "+919876543210"),
            TrustedContact.parse(" Sample contact ", "+91 (98765) 43210"))
    }

    @Test fun rejectsInvalidOrActionLikeNumbers() {
        listOf("123", "sms:5551234567", "5551234567;5557654321", "*1234567#", "1234567890123456")
            .forEach { assertNull(TrustedContact.parse("Sample contact", it)) }
        assertNull(TrustedContact.parse("Name\nOther", "5551234567"))
    }
}
