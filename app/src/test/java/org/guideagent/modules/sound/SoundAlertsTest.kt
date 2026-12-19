package org.guideagent.modules.sound

import org.guideagent.core.Haptic
import org.junit.Assert.*
import org.junit.Test

class SoundAlertsTest {
    @Test fun duplicateOrDelayedWindowsCannotConfirmARoadSound() {
        for (type in listOf(SoundType.HORN, SoundType.SIREN, SoundType.SHOUT)) {
            val alerts = SoundAlerts()
            val sound = mapOf(type.labels.first() to 0.85f)
            assertTrue(alerts.classify(sound, 0.5f, 100L).isEmpty())
            assertTrue(alerts.classify(sound, 0.5f, 100L).isEmpty())
            assertTrue(alerts.classify(sound, 0.5f, 5_000L).isEmpty())
            assertEquals(type.haptic, alerts.classify(sound, 0.5f, 5_500L).single().haptic)
            assertTrue(alerts.classify(sound, 0.5f, 10_000L).isEmpty())
        }
    }

    @Test fun roadSoundRequiresConfirmationAndRejectsWind() {
        val alerts = SoundAlerts()
        val siren = mapOf("Siren" to 0.81f)
        assertTrue(alerts.classify(siren, 0.5f, 0).isEmpty())
        assertEquals(Haptic.SIREN, alerts.classify(siren, 0.5f, 500).single().haptic)
        assertTrue(alerts.classify(mapOf("Siren" to 0.84f, "Wind" to 0.80f), 0.5f, 3000).isEmpty())
    }

    @Test fun hornAndDoorbellHaveDistinctSignatures() {
        val alerts = SoundAlerts()
        val events = alerts.classify(mapOf("Vehicle horn, car horn, honking" to 0.95f,
            "Doorbell" to 0.7f), 0.5f, 0)
        assertEquals(setOf(Haptic.HORN, Haptic.DOORBELL), events.map { it.haptic }.toSet())
    }

    @Test fun sensitivityChangesAcceptance() {
        val quietKnock = mapOf("Knock" to 0.39f)
        assertTrue(SoundAlerts().classify(quietKnock, 0f, 0).isEmpty())
        assertEquals(Haptic.KNOCK, SoundAlerts().classify(quietKnock, 1f, 0).single().haptic)
    }

    @Test fun shoutRequiresStrongDistinctEvidence() {
        val alerts = SoundAlerts()
        val sounds = mapOf("Shout" to 0.83f)
        assertTrue(alerts.classify(sounds, 0.5f, 0).isEmpty())
        val alert = alerts.classify(sounds, 0.5f, 500).single()
        assertEquals(Haptic.SHOUT, alert.haptic)
        assertEquals(org.guideagent.core.Priority.WARNING, alert.priority)
        assertTrue(alerts.classify(sounds + ("Hubbub, speech noise, speech babble" to 0.8f), 0.5f, 3000).isEmpty())
    }
}

