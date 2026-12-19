package org.guideagent.modules.extended

import android.text.Editable
import android.text.TextWatcher
import android.view.View
import android.widget.EditText
import org.guideagent.assistant.LocalTextModel
import org.guideagent.assistant.textVectorCosine
import org.guideagent.ui.ToolActivity
import java.text.BreakIterator
import java.util.Locale
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.ln
import kotlin.math.sqrt

internal const val MAX_READING = 16_000
internal data class ReadingPassage(val number: Int, val text: String)

/** Extractive passages always retain the document wording and source order. */
internal class ReadingDocument(text: String, locale: Locale) {
    val passages: List<ReadingPassage>
    private val word = Regex("[\\p{L}\\p{M}\\p{N}]+")
    private fun tokens(s: String) = word.findAll(s.lowercase(Locale.ROOT)).map { it.value }.toSet()
    private val vocabulary: List<Set<String>>
    init {
        require(text.length <= MAX_READING) { "Use a passage of up to 16,000 characters." }
        val parts = mutableListOf<ReadingPassage>()
        val sentences = BreakIterator.getSentenceInstance(locale)
        for (line in text.lineSequence()) {
            sentences.setText(line)
            var from = sentences.first()
            var to = sentences.next()
            while (to != BreakIterator.DONE) {
                val sentence = line.substring(from, to).trim()
                if (sentence.any(Char::isLetterOrDigit)) parts += ReadingPassage(parts.size+1, sentence)
                from = to
                to = sentences.next()
            }
        }
        require(parts.isNotEmpty()) { "Capture, import or enter text first." }
        require(parts.size <= 150) { "Use up to 150 sentences at a time." }
        passages = parts
        vocabulary = parts.map { tokens(it.text) }
    }

    fun outline(): List<ReadingPassage> {
        val frequency = vocabulary.flatten().groupingBy { it }.eachCount()
        fun centrality(i: Int) = vocabulary[i].sumOf { ln(1.0 + frequency.getValue(it)) } /
            sqrt(vocabulary[i].size.coerceAtLeast(1).toDouble())
        val ordered = passages.indices.sortedByDescending(::centrality)
        val selected = mutableListOf<Int>()
        for (i in ordered) {
            if (selected.none { chosen ->
                    val overlap = vocabulary[i].intersect(vocabulary[chosen]).size
                    overlap.toDouble() / (vocabulary[i] + vocabulary[chosen]).size.coerceAtLeast(1) > 0.72
                }) selected += i
            if (selected.size == 3) break
        }
        return selected.sorted().map(passages::get)
    }

    fun lexical(query: String): List<Pair<ReadingPassage, Double>> {
        val queryWords = tokens(query)
        val weights = queryWords.associateWith { term -> 1.0 + ln((1.0 + passages.size)/(1 + vocabulary.count { term in it })) }
        val total = weights.values.sum().coerceAtLeast(1.0)
        return passages.mapIndexed { i, p -> p to vocabulary[i].sumOf { weights[it] ?: 0.0 }/total }
            .sortedByDescending { it.second }
    }
}

internal fun readingCompanion(host: ToolActivity, source: EditText, language: () -> String) = host.ui.card().apply {
    val ui = host.ui
    val question = textField(host, "Question or words to find")
    val answer = ui.label("", 19, ui.primary).apply {
        setTextIsSelectable(true)
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    val generation = AtomicInteger()
    var busy = false
    fun invalidate() { generation.incrementAndGet(); answer.text = "" }
    val watcher = object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
        override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = invalidate()
        override fun afterTextChanged(s: Editable?) = Unit
    }
    source.addTextChangedListener(watcher)
    question.addTextChangedListener(watcher)
    fun search(outline: Boolean) {
        if (busy) { host.status("Finishing the previous reading request. Try again in a moment."); return }
        val text = source.text.toString()
        val query = question.text.toString().trim()
        if (!outline && query.isBlank()) { host.status("Enter or dictate what to find."); return }
        val lang = ocrSpeechLanguage(language(), text)
        val token = generation.incrementAndGet()
        busy = true
        answer.text = "Reading the passage…"
        Thread({
            val result = runCatching {
                val doc = ReadingDocument(text, Locale.forLanguageTag(lang))
                val found = if (outline) doc.outline() else {
                    val lexical = doc.lexical(query)
                    val english = lang.startsWith("en")
                    val related = if (english) runCatching {
                        LocalTextModel.open(host).use { model ->
                            fun embed(s: String) = model.encode(s.take(500))
                            val target = embed(query)
                            lexical.take(50).map { (p, overlap) ->
                                check(generation.get() == token)
                                val similarity = textVectorCosine(target, embed(p.text))
                                p to (0.75 * similarity + 0.25 * overlap)
                            }.filter { it.second >= 0.45 }.sortedByDescending { it.second }.map { it.first }
                        }
                    }.getOrNull() else null
                    related?.takeIf { it.isNotEmpty() }?.take(2) ?: lexical.filter { it.second >= 0.30 }.take(2).map { it.first }
                }
                if (found.isEmpty()) "No matching passage found." else found.joinToString("\n\n") { "Passage ${it.number}. ${it.text}" }
            }
            host.runOnUiThread {
                busy = false
                if (generation.get() == token && !host.isFinishing && !host.isDestroyed) {
                    answer.text = result.getOrElse { it.message ?: "Could not read this passage." }
                    if (host.runtime.profile.speech) host.speak(answer.text.toString(), lang)
                }
            }
        }, "GuideAgent-reading").start()
    }
    addView(ui.label("Study this reading", 22, ui.primary, true))
    addView(ui.label("Get up to three sentences from your text, or find a related passage. Each result includes its original wording and passage number.", 16, ui.secondary))
    addView(ui.button("Read key passages", false) { search(true) })
    addView(question)
    addView(ui.button("Find related passages", false) { search(false) })
    addView(ui.button("Dictate a reading question", false) { host.listenTranscript { question.setText(it); search(false) } })
    addView(answer)
    host.addCleanup { invalidate() }
}
