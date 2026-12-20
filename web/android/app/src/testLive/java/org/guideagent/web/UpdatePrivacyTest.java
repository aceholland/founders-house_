package org.guideagent.web;

import org.junit.Test;
import static org.junit.Assert.*;

public class UpdatePrivacyTest {
    @Test public void onlyFreshPostApprovalAlertsQualify() {
        assertFalse(UpdatePrivacy.eligible(true, 0, 20, 30));
        assertFalse(UpdatePrivacy.eligible(true, 21, 20, 30));
        assertFalse(UpdatePrivacy.eligible(true, 20, 20, 30));
        assertFalse(UpdatePrivacy.eligible(false, 10, 20, 30));
        assertFalse(UpdatePrivacy.eligible(true, 10, 20, 19));
        assertFalse(UpdatePrivacy.eligible(true, 10, 20, 86400020));
        assertTrue(UpdatePrivacy.eligible(true, 10, 20, 21));
    }
    @Test public void dropsCodesAndSensitiveContentInEitherField() {
        for (String blocked : new String[]{"OTP arrived","Your code is blue","P.I.N. २३४५","Amount twenty rupees",
                "Bank alert","pay now","Your account balance","PIN","मेरी पिन","private","Sign in at https://example.org",
                "Medical appointment", "card payment", "hello\u200Bguest", "123456", "Your verification"}) {
            assertFalse(blocked, UpdatePrivacy.matches(blocked, "Hello", ""));
            assertFalse(blocked, UpdatePrivacy.matches("Asha", blocked, ""));
        }
    }
    @Test public void requiresExactSenderWhenSelected() {
        assertTrue(UpdatePrivacy.matches("Asha", "Hello friend!", ""));
        assertTrue(UpdatePrivacy.matches("Asha", "Hello friend!", "asha"));
        assertFalse(UpdatePrivacy.matches("Asha", "Hello friend!", "Ash"));
        assertFalse(UpdatePrivacy.matches("Asha", "", ""));
        assertFalse(UpdatePrivacy.matches(null, "Hello friend", ""));
    }
    @Test public void excludesObfuscatedCodesAndRedactions() {
        for (String value : new String[]{"O.T.P.", "P I N", "two three four five", "Sign-in", "Pass key",
                "New message", "redacted", "ओ टी पी", "यूपीआई", "सत्यापन", "पैसा"}) {
            assertFalse(value, UpdatePrivacy.safe(value));
        }
    }
    @Test public void quietIntervalsIncludeStartAndWrapMidnight() {
        assertTrue(UpdatePrivacy.quiet(1320, 1320, 420));
        assertTrue(UpdatePrivacy.quiet(2, 1320, 420));
        assertFalse(UpdatePrivacy.quiet(420, 1320, 420));
        assertTrue(UpdatePrivacy.quiet(540, 540, 600));
        assertFalse(UpdatePrivacy.quiet(500, 540, 600));
        assertFalse(UpdatePrivacy.quiet(540, 540, 540));
    }
}
