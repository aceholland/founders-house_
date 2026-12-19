package org.guideagent.core

import org.junit.Assert.*
import org.junit.Test

class BrailleAlertOutputTest {
    private val siren = FeedbackEvent("SIREN", Priority.DANGER, "Siren nearby", 1f, Haptic.SIREN)
    private val knock = FeedbackEvent("KNOCK", Priority.INFO, "Knock at the door", .3f, Haptic.KNOCK)

    @Test fun currentAndLastTrackHighestPrioritySensorAlert() {
        val output = BrailleAlertOutput { Profile(brailleAlerts = true) }
        val engine = FeedbackEngine(listOf(output))
        assertNull(output.currentAlert())
        assertNull(output.mostRecentAlert())

        engine.replace("guide", listOf(siren))
        engine.replace("sound", listOf(knock))
        assertEquals(siren, output.currentAlert()?.event)
        assertEquals(siren, output.mostRecentAlert()?.event)
        engine.clear("guide")
        assertEquals(knock, output.currentAlert()?.event)
        engine.clear("sound")
        assertNull(output.currentAlert())
        assertEquals(knock, output.mostRecentAlert()?.event)
    }

    @Test fun localizedHindiAlertCanBeReadAndRetranslatedAfterProfileChange() {
        var profile = Profile(language = "hi-IN", brailleAlerts = true)
        val output = BrailleAlertOutput { profile }
        output.show(siren, true)
        val alert = requireNotNull(output.currentAlert())
        assertEquals("hi-IN", alert.language)
        assertEquals("पास में सायरन", alert.message)
        assertEquals(0, alert.translation.unsupportedCount)
        assertTrue(alert.translation.cells.isNotEmpty())

        output.clear()
        profile = profile.copy(language = "en-IN")
        output.refreshProfile()
        assertNull(output.currentAlert())
        assertEquals("Siren nearby", output.mostRecentAlert()?.message)
        assertEquals("en-IN", output.mostRecentAlert()?.language)
    }

    @Test fun listenerRespectsOptInWhileExplicitReadingRemainsAvailable() {
        var profile = Profile(brailleAlerts = false)
        val output = BrailleAlertOutput { profile }
        val updates = mutableListOf<BrailleAlert?>()
        output.listener = { updates.add(it) }
        output.show(siren, true)
        assertNull(updates.last())
        assertNotNull(output.currentAlert())

        profile = profile.copy(brailleAlerts = true)
        output.refreshProfile()
        assertEquals(siren, updates.last()?.event)
        output.clear()
        assertNull(updates.last())
        assertEquals(siren, output.mostRecentAlert()?.event)
    }

    @Test fun hindiProfileRetainsEnglishFallbackForUnmappedAlert() {
        val output = BrailleAlertOutput { Profile(language = "hi-IN", brailleAlerts = true) }
        val fallback = FeedbackEvent("other", Priority.WARNING, "Check path", .6f, Haptic.NEAR)
        output.show(fallback, false)
        val alert = requireNotNull(output.currentAlert())
        assertEquals("en-IN", alert.language)
        assertEquals("Check path", alert.message)
        assertEquals(0, alert.translation.unsupportedCount)
    }

    @Test fun ordinaryOfflineHindiSafetyPhrasesHaveNoUnsupportedCharacters() {
        val output = BrailleAlertOutput { Profile(language = "hi-IN") }
        for (key in listOf("SIREN", "HORN", "ALARM", "DOORBELL", "KNOCK", "drop-off", "depth-unavailable",
            "guide-unavailable", "sound-unavailable", "guide-error", "collision", "terrain-DROP-ahead",
            "terrain-RISE-left", "terrain-OVERHEAD-right", "terrain-STEEP-ahead")) {
            output.show(siren.copy(key = key, message = "Stop, obstacle ahead"), true)
            val alert = requireNotNull(output.currentAlert())
            assertEquals(key, "hi-IN", alert.language)
            assertEquals(key, 0, alert.translation.unsupportedCount)
        }
    }
}
