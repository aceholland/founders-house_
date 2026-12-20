package org.guideagent.web;

import org.junit.Test;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import static org.junit.Assert.*;

public class CaptionWordsTest {
    private final Map<String, String> signs = new HashMap<>();
    public CaptionWordsTest() {
        for (String label : new String[] { "hello", "dog", "cat", "thank you", "school", "good morning" })
            signs.put(label, label.replace(' ', '_') + ".mp4");
    }

    @Test public void exactWordsAndPhrasesPreserveOrder() {
        assertEquals(Arrays.asList("good morning", "school", "thank you"),
                CaptionWords.matches("Good MORNING! Welcome to school. Thank you.", signs));
        assertTrue(CaptionWords.matches("category dogs preschool thank goodness", signs).isEmpty());
    }

    @Test public void recentSignsReplaceAnUnboundedBacklog() {
        assertEquals(Arrays.asList("cat", "dog", "thank you"),
                CaptionWords.matches("Hello school cat dog thank you", signs));
    }

    @Test public void compactCaptionsRetainRecentContext() {
        assertEquals("Hello", CaptionWords.latest("Hello"));
        assertEquals("… two three four five six seven eight nine ten",
                CaptionWords.latest("one two three four five six seven eight nine ten"));
    }
}
