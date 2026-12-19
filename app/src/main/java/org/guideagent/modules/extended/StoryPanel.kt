package org.guideagent.modules.extended

import android.graphics.Typeface
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.InputFilter
import android.text.SpannableString
import android.text.Spanned
import android.text.style.BackgroundColorSpan
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.view.Gravity
import android.view.View
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.Spinner
import org.guideagent.modules.sign.ReferenceSignLibrary
import org.guideagent.modules.sign.SignTemplateStore
import org.guideagent.modules.sign.signLabelKey
import org.guideagent.core.AssistantInput
import org.guideagent.ui.ToolActivity

internal fun buildStoryPanel(host: ToolActivity): LinearLayout = StoryPanel(host).view

private class StoryPanel(private val host: ToolActivity) {
    private val ui = host.ui
    private val main = Handler(Looper.getMainLooper())
    private val learned = SignTemplateStore(host).load().orEmpty().associateBy { signLabelKey(it.label) }
    private val reference = playbackReferences(host)
    val view = ui.column()
    private var text = ""
    private var units = emptyList<StoryUnit>()
    private var index = 0
    private var running = false
    private var generation = 0
    private var scheduled: Runnable? = null
    private var speechPending = false

    private val editor = textField(host, "Paste or type your own short story", multiline = true).apply {
        filters = arrayOf(InputFilter.LengthFilter(MAX_STORY_TEXT))
        isSaveEnabled = false
    }
    private val caption = ui.label("", 25, ui.primary).apply { setTextIsSelectable(true) }
    private val highlighted = ui.label("", 24, ui.accent, true)
    private val visualStatus = ui.label("", 18, ui.secondary)
    private val progress = ui.label("", 16, ui.secondary)
    private val skeleton = SignSkeletonView(host, ui.primary, ui.accent, ui.warning).apply {
        background = ui.surface(ui.neutral, ui.border)
        contentDescription = "Saved hand and body sign trajectory"
        visibility = View.GONE
    }
    private val video = LocalMediaView(host).apply {
        contentDescription = "Indian Sign Language reference video"
        setMuted(true)
        visibility = View.GONE
    }
    private val wordCard = ui.label("", 34, ui.primary, true).apply {
        gravity = Gravity.CENTER
        background = ui.surface(ui.roseLight, ui.border)
    }
    private val narration = ui.checkBox("Read each highlighted word aloud",
        host.runtime.profile.speech && host.runtime.profile.assistantInput == AssistantInput.VOICE_FIRST)
    private val slower = ui.checkBox("Extra reading time", false)
    private val play = ui.button("Play story", true, ::togglePlay)
    private val previous = ui.button("Previous word or phrase", false) { move(-1) }
    private val next = ui.button("Next word or phrase", false) { move(1) }
    private val previousSentence = ui.button("Previous caption", false) { changeCaption(false) }
    private val nextSentence = ui.button("Next caption", false) { changeCaption(true) }
    private val replay = ui.button("Replay current sign", false) {
        pausePlayback()
        render(playVisual = true)
    }

    init {
        ui.addBlock(view, ui.card().apply {
            addView(ui.label("Choose a story", 23, ui.primary, true))
            // Kahani's reading-group/story selection, adapted to self-selected reading levels.
            // Copyright 2020 Ajay Gujja, MIT. Original stories and independently licensed videos.
            var available = ORIGINAL_STORIES
            val picker = Spinner(host, Spinner.MODE_DROPDOWN).apply {
                contentDescription = "Choose an original read-along story"
                minimumHeight = ui.dp(56)
                adapter = ArrayAdapter(host, android.R.layout.simple_spinner_item,
                    ORIGINAL_STORIES.map { it.title }).apply {
                    setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
                }
                onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                    override fun onItemSelected(parent: AdapterView<*>?, selected: View?, position: Int, id: Long) {
                        val story = available.getOrNull(position) ?: return
                        if (running && text == story.text.trim()) return
                        editor.setText(story.text)
                        prepare(story.text, reveal = false)
                    }
                    override fun onNothingSelected(parent: AdapterView<*>?) = Unit
                }
            }
            val levels = listOf("All reading levels") + ReadingLevel.entries.map { it.title }
            val level = Spinner(host, Spinner.MODE_DROPDOWN).apply {
                contentDescription = "Story reading level"
                minimumHeight = ui.dp(56)
                adapter = ArrayAdapter(host, android.R.layout.simple_spinner_dropdown_item, levels)
                onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                    override fun onNothingSelected(parent: AdapterView<*>?) = Unit
                    override fun onItemSelected(parent: AdapterView<*>?, selected: View?, position: Int, id: Long) {
                        val chosen = ReadingLevel.entries.getOrNull(position-1)
                        val filtered = ORIGINAL_STORIES.filter { chosen == null || it.level == chosen }
                        if (filtered == available) return
                        available = filtered
                        picker.adapter = ArrayAdapter(host, android.R.layout.simple_spinner_dropdown_item, filtered.map { it.title })
                        editor.setText(filtered.first().text)
                        prepare(filtered.first().text, reveal = false)
                    }
                }
            }
            addView(level)
            addView(picker)
            addView(ui.button("Play selected story", true) { prepare(editor.text.toString(), reveal = true) })
            host.addOptions(this, "story editor", ui.column().apply {
                addView(editor)
                addView(ui.button("Choose local text file", false, ::importText))
                addView(ui.button("Read edited story", true) { prepare(editor.text.toString(), reveal = true) })
            })
        })
        ui.addBlock(view, ui.card(ui.blue, ui.divider).apply {
            addView(ui.label("Read along", 23, ui.primary, true))
            addView(progress)
            addView(play)
            addView(caption)
            addView(highlighted)
            val stage = FrameLayout(host).apply {
                addView(wordCard, FrameLayout.LayoutParams(-1, -1))
                addView(skeleton, FrameLayout.LayoutParams(-1, -1))
                addView(video, FrameLayout.LayoutParams(-1, -1))
            }
            addView(stage, LinearLayout.LayoutParams(-1, ui.dp(260)))
            addView(visualStatus)
            host.addOptions(this, "reading controls", ui.column().apply {
                addView(previous)
                addView(next)
                addView(previousSentence)
                addView(nextSentence)
                addView(replay)
                addView(ui.button("Start story again", false) {
                    pausePlayback()
                    index = 0
                    togglePlay()
                })
                addView(slower)
                addView(narration)
                addView(ui.label("Narration uses an installed offline voice. Vocabulary clips illustrate words and phrases. Fluent ISL has its own grammar.", 16, ui.secondary))
            })
            if (reference.isNotEmpty()) addView(ui.label(ReferenceSignLibrary.CREDIT, 14, ui.secondary))
        })
        editor.setText(ORIGINAL_STORIES.first().text)
        prepare(ORIGINAL_STORIES.first().text, reveal = false)
        host.onVoiceLaunch("tell me a story", "read a story", "कहानी सुनाओ") {
            narration.isChecked = host.runtime.profile.speech
            prepare(editor.text.toString(), reveal = true)
        }
        host.beforeVoiceAction(::pausePlayback)
        host.voiceAction("play", "play story", "resume") { if (!running) togglePlay() }
        host.voiceAction("pause", "pause story") { pausePlayback(); host.status("Story paused.") }
        host.voiceAction("next", "next caption") { changeCaption(true) }
        host.voiceAction("previous", "previous caption") { changeCaption(false) }
        host.addCleanup { pausePlayback(); video.clear() }
    }

    private fun prepare(value: String, reveal: Boolean) {
        val candidate = value.trim()
        val steps = storyUnits(candidate, learned.keys + reference.keys)
        if (steps.isEmpty()) {
            host.status("Enter a readable story of up to $MAX_STORY_TEXT characters.")
            return
        }
        pausePlayback()
        text = candidate
        units = steps
        index = 0
        render(playVisual = false)
        if (reveal) togglePlay()
    }

    private fun importText() {
        pausePlayback()
        host.pickDocument("text/plain") { uri ->
            host.status("Reading the selected text file…")
            Thread({
                val loaded = runCatching { readLocalText(host, uri, MAX_STORY_TEXT * 4) }
                host.runOnUiThread {
                    if (host.isDestroyed || host.isFinishing) return@runOnUiThread
                    val value = loaded.getOrNull()
                    if (value == null || value.length > MAX_STORY_TEXT) {
                        host.status("Use a UTF-8 text file of up to $MAX_STORY_TEXT characters.")
                    } else {
                        editor.setText(value)
                        prepare(value, reveal = true)
                    }
                }
            }, "GuideStoryText").start()
        }
    }

    private fun togglePlay() {
        if (running) {
            pausePlayback()
            return
        }
        if (units.isEmpty()) return
        running = true
        play.text = "Pause story"
        host.status("")
        host.bringIntoView(play)
        render(playVisual = true)
    }

    private fun move(delta: Int) {
        if (units.isEmpty()) return
        pausePlayback()
        index = (index + delta).coerceIn(units.indices)
        render(playVisual = true)
    }

    private fun changeCaption(forward: Boolean) {
        val target = adjacentStoryCaption(units, index, forward) ?: return
        move(target-index)
    }

    private fun pausePlayback() {
        running = false
        generation++
        scheduled?.let(main::removeCallbacks)
        scheduled = null
        skeleton.stop()
        video.pause()
        host.runtime.cancelAssistantSpeech()
        play.text = "Play story"
    }

    private fun dwell(words: String): Long = (words.length * 60L + 450L).coerceAtLeast(850L)

    private fun schedule(token: Int, durationMs: Long) {
        scheduled?.let(main::removeCallbacks)
        if (!running) return
        val gap = if (slower.isChecked) durationMs + durationMs / 3 + 400 else durationMs + 180
        val speechDeadline = SystemClock.uptimeMillis() + maxOf(12_000, gap)
        scheduled = Runnable {
            if (token != generation || !running) return@Runnable
            if (speechPending && SystemClock.uptimeMillis() < speechDeadline) {
                scheduled?.let { main.postDelayed(it, 100) }
                return@Runnable
            }
            if (index == units.lastIndex) {
                pausePlayback()
                host.status("Story finished.")
                visualStatus.text = "Story complete. Start again to reread."
            } else {
                index++
                render(playVisual = true)
            }
        }.also { main.postDelayed(it, gap) }
    }

    private fun render(playVisual: Boolean) {
        val unit = units.getOrNull(index) ?: return
        generation++
        val token = generation
        scheduled?.let(main::removeCallbacks)
        scheduled = null
        skeleton.clear()
        skeleton.visibility = View.GONE
        video.clear()
        video.visibility = View.GONE
        wordCard.visibility = View.VISIBLE
        host.runtime.cancelAssistantSpeech()
        val words = unit.words(text)
        caption.text = SpannableString(text.substring(unit.captionStart, unit.captionEnd)).apply {
            val start = unit.start - unit.captionStart
            val end = unit.end - unit.captionStart
            setSpan(BackgroundColorSpan(ui.gold), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            setSpan(ForegroundColorSpan(ui.primary), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            setSpan(StyleSpan(Typeface.BOLD), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        highlighted.text = words
        wordCard.text = words
        progress.text = "Reading step ${index + 1} of ${units.size}"
        previous.isEnabled = index > 0
        next.isEnabled = index < units.lastIndex
        previousSentence.isEnabled = adjacentStoryCaption(units, index, false) != null
        nextSentence.isEnabled = adjacentStoryCaption(units, index, true) != null
        speechPending = playVisual && narration.isChecked
        if (speechPending) {
            val narrationLanguage = when {
                words.any { it in '\u0900'..'\u097f' } -> "hi-IN"
                words.any { it in '\u0b80'..'\u0bff' } -> "ta-IN"
                words.any { it in '\u0c00'..'\u0c7f' } -> "te-IN"
                else -> host.runtime.profile.language.takeIf { it.startsWith("en") } ?: "en-IN"
            }
            // Adapted from Kahani Black_Sheep.java, MIT, Copyright 2020 ajay gujja.
            // Wait for utterance completion as well as the matching sign's display time.
            val accepted = host.runtime.speakPrompt(words, narrationLanguage, { failure ->
                if (token == generation) {
                    speechPending = false
                    host.status(failure)
                }
            }) { if (token == generation) speechPending = false }
            if (!accepted) speechPending = false
        }
        val taught = learned[unit.key]
        val example = reference[unit.key]
        replay.isEnabled = taught != null || example != null
        when {
            taught != null -> {
                val clip = taught.examples.first()
                wordCard.visibility = View.GONE
                skeleton.visibility = View.VISIBLE
                visualStatus.text = "Taught sign for ${taught.label}"
                if (playVisual) skeleton.play(clip) {} else skeleton.showAt(clip, 0f)
                schedule(token, maxOf(clip.durationMs.toLong(), dwell(words)))
            }
            example != null -> {
                visualStatus.text = "${example.sourceTitle} for ${example.label}"
                if (playVisual) {
                    wordCard.visibility = View.GONE
                    video.visibility = View.VISIBLE
                    schedule(token, 10_000)
                    video.loadSign(example, onPrepared = { duration ->
                        if (token == generation) schedule(token, maxOf(duration.toLong(), dwell(words)))
                    }, onError = {
                        if (token == generation) {
                            video.visibility = View.GONE
                            wordCard.visibility = View.VISIBLE
                            visualStatus.text = "Reference video unavailable. Read the highlighted text."
                            schedule(token, dwell(words))
                        }
                    })
                }
            }
            else -> {
                visualStatus.text = "Read the highlighted text. There is no taught or reference sign for this word."
                schedule(token, dwell(words))
            }
        }
    }
}
