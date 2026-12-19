package org.guideagent.modules.control

import org.junit.Assert.*
import org.junit.Test

class VerifiedScreenReaderTest {
    @Test fun grantReadsOnlyTheChosenPackageOnceBeforeExpiry() {
        var now = 1_000L
        val grant = ScreenReadGrant { now }
        grant.issue("com.android.settings")
        assertFalse(grant.consume("com.example.other"))
        assertTrue(grant.consume("com.android.settings"))
        assertFalse(grant.consume("com.android.settings"))
        grant.issue("com.android.settings")
        now += 12_000L
        assertNull(grant.pending())
        assertFalse(grant.consume("com.android.settings"))
    }

    @Test fun excludesPrivateEditableAndProtectedLabels() {
        assertEquals("Display settings", safeSpokenScreenLabel("Display settings", false, false))
        assertNull(safeSpokenScreenLabel("Private draft", true, false))
        assertNull(safeSpokenScreenLabel("Protected screen", false, true))
        assertNull(safeSpokenScreenLabel("Enter your UPI PIN", false, false))
        assertNull(safeSpokenScreenLabel("123456", false, false))
    }
}
