package org.guideagent.modules.registrationhandoff

import android.text.InputType
import org.junit.Assert.*
import org.junit.Test

class RegistrationGrantTest {
    private val provider = ProviderIdentity("org.example.practice", 11111, 5123)
    private val values = mapOf(ContactField.NAME to "Practice Person", ContactField.EMAIL to "test@example.invalid")

    @Test fun onlySelectedInstallationCanRedeemOneLockedOffer() {
        val grant = RegistrationGrant()
        assertTrue(grant.arm(provider, values, 100, 2100))
        val offer = grant.offer(provider, 200)!!
        assertEquals(values.keys, offer.fields)
        assertNull(grant.offer(provider.copy(packageName = "org.other"), 200))
        assertNull(grant.redeem(offer.token, provider.copy(uid = 22222), 500))
        assertNull(grant.redeem(offer.token, provider.copy(firstInstalledAt = 9000), 500))
        assertNull(grant.redeem("unknown", provider, 600))
        assertEquals(values, grant.redeem(offer.token, provider, 620))
        assertNull(grant.redeem(offer.token, provider, 621))
    }

    @Test fun cachedSuggestionsCannotSurviveReplacementCancellationOrDeadline() {
        val grant = RegistrationGrant()
        assertFalse(grant.arm(provider, values, 100, 100))
        assertTrue(grant.arm(provider, values, 100, 35000))
        val original = grant.offer(provider, 200)!!
        assertTrue(grant.arm(provider, values, 200, 35000))
        assertNull(grant.redeem(original.token, provider, 201))
        val replacement = grant.offer(provider, 202)!!
        grant.clear()
        assertNull(grant.redeem(replacement.token, provider, 203))
        assertTrue(grant.arm(provider, values, 400, 500))
        val short = grant.offer(provider, 450)!!
        assertNull(grant.redeem(short.token, provider, 500))
        assertTrue(grant.arm(provider, values, 1000, 999999))
        val bounded = grant.offer(provider, 2000)!!
        assertNull(grant.redeem(bounded.token, provider, 121000))
    }

    @Test fun onlyExactContactHintsAndOrdinaryFieldsQualify() {
        assertEquals(ContactField.NAME, contactField(listOf("personName")))
        assertEquals(ContactField.EMAIL, contactField(listOf("emailAddress")))
        assertEquals(ContactField.PHONE, contactField(listOf("phoneNumber")))
        for (hints in listOf(emptyList(), listOf("username"), listOf("emailAddress", "username"),
            listOf("phoneNumber", "emailAddress"), listOf("personNameGiven"), listOf("smsOTPCode"))) {
            assertNull(contactField(hints))
        }
        for (field in listOf("password", "creditCardNumber", "signature", "guardianName", "payment_id",
            "emergencyContact", "verificationCode", "otp", "insurance_id", "dob")) {
            assertTrue(field, sensitiveFieldIdentifier(field))
        }
        assertFalse(sensitiveFieldIdentifier("patientFullName"))
        assertTrue(passwordInput(InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD))
        assertTrue(passwordInput(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD))
        assertFalse(passwordInput(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS))
    }
}
