package org.guideagent.modules.extended

import org.guideagent.modules.sign.ReferenceSign
import org.guideagent.modules.sign.ReferenceSignLibrary
import org.junit.Assert.*
import org.junit.Test

class StoryContentTest {
    @Test fun captionNavigationRetainsWholeSentencesAndFiltersHaveContent() {
        val steps = storyUnits("Hello, Mina. Good morning! One more.", listOf("Good morning"))
        assertEquals(2, adjacentStoryCaption(steps, 0, true))
        assertEquals(0, adjacentStoryCaption(steps, 2, false))
        assertNull(adjacentStoryCaption(steps, 0, false))
        assertNull(adjacentStoryCaption(steps, steps.lastIndex, true))
        assertTrue(ReadingLevel.entries.all { level -> ORIGINAL_STORIES.any { it.level == level } })
    }
    @Test fun longestExactPhraseIsHighlightedAndUnknownWordsRemain() {
        val text = "Hello! Good morning, birdhouse. Good. Morning."
        val units = storyUnits(text, listOf("Hello", "Good", "Good morning", "Bird"))
        assertEquals(listOf("Hello", "Good morning", "birdhouse", "Good", "Morning"),
            units.map { it.words(text) })
        assertEquals("good morning", units[1].key)
        assertEquals("birdhouse", units[2].key)
        assertNotEquals("bird", units[2].key)
        assertEquals("Hello! ", text.substring(units[0].captionStart, units[0].captionEnd))
        units.forEach {
            assertTrue(it.captionStart <= it.start)
            assertTrue(it.end <= it.captionEnd)
        }
    }

    @Test fun unicodeStoriesAndBoundedOriginalContentRemainReadable() {
        val text = "नमस्ते दोस्त। धन्यवाद!"
        val units = storyUnits(text, listOf("नमस्ते दोस्त", "धन्यवाद"))
        assertEquals(listOf("नमस्ते दोस्त", "धन्यवाद"), units.map { it.words(text) })
        assertTrue(storyUnits("!".repeat(100), emptyList()).isEmpty())
        assertTrue(storyUnits("x".repeat(MAX_STORY_TEXT + 1), emptyList()).isEmpty())
        assertTrue(ORIGINAL_STORIES.all { storyUnits(it.text, emptyList()).isNotEmpty() })
    }

    @Test fun hindiCaptionVocabularyUsesExistingIsolatedSignReferences() {
        val signs = listOf(ReferenceSign("hello", "hello.mp4", 1000), ReferenceSign("friend", "friend.mp4", 1000),
            ReferenceSign("thank you", "thank_you.mp4", 1000))
        val index = ReferenceSignLibrary.captionIndex(signs)
        val text = "नमस्ते दोस्त। धन्यवाद! आज"
        val units = storyUnits(text, index.keys)
        assertEquals(listOf("hello", "friend", "thank you", null), units.map { index[it.key]?.label })
        assertEquals(index["hello"], index["नमस्ते"])
    }
}
