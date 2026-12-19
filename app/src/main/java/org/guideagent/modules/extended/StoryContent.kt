package org.guideagent.modules.extended

import org.guideagent.modules.sign.signLabelKey

internal const val MAX_STORY_TEXT = 8_000

internal enum class ReadingLevel(val title: String) { SHORT("Starting to read"), INDEPENDENT("Independent reading") }
internal data class StoryDefinition(val title: String, val text: String, val level: ReadingLevel = ReadingLevel.INDEPENDENT)

/** Original short read-along stories for use without a download or account. */
internal val ORIGINAL_STORIES = listOf(
    StoryDefinition("The little bird", """
        Good morning! Mina sees a little bird outside her window.
        The bird has a hurt wing. Mina asks her mother for help.
        They make a warm place for the bird. A doctor checks its wing.
        The next day, the bird can fly again. Mina smiles and says, thank you.
        Even a small act of kindness can make a big difference.
    """.trimIndent()),
    StoryDefinition("A new friend at school", """
        Hello! Today, Ravi goes to school.
        His teacher welcomes a new student. Ravi asks the student to sit with him.
        At lunch they draw a cat, a dog and a fish.
        Ravi says, you are my friend. They go home with happy smiles.
        Everyone deserves a friend who makes them feel welcome.
    """.trimIndent()),
    StoryDefinition("A quiet good night", """
        The sun goes down. A little dog waits by the door.
        Father and mother take the dog for a short walk.
        They see a cat sitting under a tree and a bird flying home.
        At home they read a story together. The child says, good night.
        The family rests, ready for another lovely day.
    """.trimIndent()),
    StoryDefinition("मेरा दोस्त", """
        सुबह मीरा स्कूल गई। वहाँ एक नया बच्चा आया था।
        मीरा ने कहा, नमस्ते। दोनों ने साथ में चित्र बनाए।
        छुट्टी के समय उन्होंने अपना खाना बाँटा।
        मीरा ने कहा, धन्यवाद। आज उसे एक नया दोस्त मिला।
    """.trimIndent(), ReadingLevel.SHORT),
    StoryDefinition("Who is at school?", "Hello! A bird sits by the school. A cat sits by the door. The teacher waves. Hello, teacher!", ReadingLevel.SHORT),
    StoryDefinition("घर की चिड़िया", "नमस्ते! घर में एक चिड़िया आई। माँ ने पानी रखा। चिड़िया ने पानी पिया। फिर वह उड़ गई।", ReadingLevel.SHORT)
)

internal fun adjacentStoryCaption(units: List<StoryUnit>, index: Int, forward: Boolean): Int? {
    val current = units.getOrNull(index) ?: return null
    if (forward) return (index+1 until units.size).firstOrNull { units[it].captionStart != current.captionStart }
    val previous = (index-1 downTo 0).firstOrNull { units[it].captionStart != current.captionStart } ?: return null
    return units.indexOfFirst { it.captionStart == units[previous].captionStart }
}

internal data class StoryUnit(val start: Int, val end: Int, val captionStart: Int, val captionEnd: Int, val key: String) {
    fun words(text: String) = text.substring(start, end)
}

private val storyWord = Regex("[\\p{L}\\p{M}\\p{N}]+(?:['’\\-][\\p{L}\\p{M}\\p{N}]+)*")
private val sentenceEnds = setOf('.', '!', '?', '।', '\n')

/**
 * Preserve the original story and highlight exact contiguous words. Prefer the
 * longest enrolled label where several labels begin at the same word.
 */
internal fun storyUnits(text: String, availableLabels: Collection<String>): List<StoryUnit> {
    if (text.length !in 1..MAX_STORY_TEXT) return emptyList()
    val tokens = storyWord.findAll(text).map { it.range }.toList()
    if (tokens.isEmpty()) return emptyList()
    val keys = availableLabels.map(::signLabelKey).filter { it.isNotBlank() }.toSet()
    val maxWords = keys.maxOfOrNull { it.split(' ').size }?.coerceIn(1, 16) ?: 1
    data class Span(val start: Int, val end: Int, val key: String)
    val spans = mutableListOf<Span>()
    var index = 0
    while (index < tokens.size) {
        val start = tokens[index].first
        var matchedEnd = index
        for (candidateEnd in minOf(tokens.lastIndex, index + maxWords - 1) downTo index) {
            val key = signLabelKey(text.substring(start, tokens[candidateEnd].last + 1))
            if (key in keys) {
                matchedEnd = candidateEnd
                break
            }
        }
        val end = tokens[matchedEnd].last + 1
        spans += Span(start, end, signLabelKey(text.substring(start, end)))
        index = matchedEnd + 1
    }
    val result = mutableListOf<StoryUnit>()
    var first = 0
    for (i in spans.indices) {
        val nextStart = spans.getOrNull(i + 1)?.start ?: text.length
        val boundary = text.substring(spans[i].end, nextStart)
        if (i == spans.lastIndex || boundary.any { it in sentenceEnds } ||
            nextStart - spans[first].start > 110) {
            val captionStart = if (first == 0) 0 else spans[first].start
            val captionEnd = nextStart.coerceAtLeast(spans[i].end)
            for (j in first..i) {
                val span = spans[j]
                result += StoryUnit(span.start, span.end, captionStart, captionEnd, span.key)
            }
            first = i + 1
        }
    }
    return result
}
