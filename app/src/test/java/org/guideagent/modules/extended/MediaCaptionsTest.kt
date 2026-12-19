package org.guideagent.modules.extended

import org.guideagent.modules.sign.signLabelKey
import org.junit.Assert.*
import org.junit.Test

class MediaCaptionsTest {
    @Test fun srtUsesMediaTimeAndKeepsReadableExactCueText() {
        val cues = requireNotNull(parseMediaCaptions(
            "1\r\n00:00:01,000 --> 00:00:03,500\r\n<i>Good morning!</i>\r\n\r\n" +
                "2\r\n00:00:04,000 --> 00:00:05,000\r\nGood morning everyone\r\n"
        ))
        assertEquals(2, cues.size)
        assertNull(captionAt(cues, 999))
        val active = requireNotNull(captionAt(cues, 2_250))
        assertEquals("good morning", signLabelKey(active.text))
        assertEquals(0.5f, captionFraction(active, 2_250), 0.0001f)
        assertNull(captionAt(cues, 3_500))
        assertNotEquals("good morning", signLabelKey(cues[1].text))
    }

    @Test fun vttSupportsMillisecondsAndOverlappingCues() {
        val cues = requireNotNull(parseMediaCaptions(
            "WEBVTT\n\nfirst\n00:00.000 --> 00:05.250\nFirst &amp; longer\n\n" +
                "second\n00:02.000 --> 00:03.000 align:start\nSecond\n"
        ))
        assertEquals("First & longer", captionAt(cues, 500)?.text)
        assertEquals("Second", captionAt(cues, 2_500)?.text)
        assertEquals("First & longer", captionAt(cues, 3_500)?.text)
        assertNull(parseMediaCaptions("00:00:03,000 --> 00:00:02,000\nBad"))
        assertNull(parseMediaCaptions("00:00:99,000 --> 00:01:00,000\nBad"))
        assertNull(parseMediaCaptions("No timing information."))
    }
}
