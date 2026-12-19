package org.guideagent.ui

import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView

/** Live captions display only microphone transcripts; they never become assistant commands. */
internal class LiveCaptionsPanel(private val ui: GuideUi, onToggle: () -> Unit) {
    val view = ui.card(ui.blue)
    private val status = ui.label("Tap Start to transcribe nearby speech with ElevenLabs.", 16, ui.secondary)
    private val transcript = ui.label("", 23, ui.primary).apply {
        setTextIsSelectable(true)
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val history = ScrollView(view.context).apply {
        visibility = View.GONE
        addView(transcript)
    }
    private val partial = ui.label("", 25, ui.secondary).apply { visibility = View.GONE }
    private val toggle = ui.button("Start live captions", true, onToggle)
    private var finalText = ""

    init {
        view.addView(ui.label("Live captions", 26, ui.primary, true))
        view.addView(ui.label("Microphone speech is sent to ElevenLabs until you stop. Starting captions pauses other assistance modes.", 16, ui.secondary))
        view.addView(status)
        view.addView(toggle)
        view.addView(partial)
        view.addView(history, LinearLayout.LayoutParams(-1, ui.dp(180)))
        view.addView(ui.button("Clear captions", false) {
            finalText = ""
            transcript.text = ""
            history.visibility = View.GONE
            setPartial("")
        })
    }

    fun active(active: Boolean, note: String) {
        toggle.text = if (active) "Stop live captions" else "Start live captions"
        status.text = note
        if (active) ui.styleRoseButton(toggle) else ui.styleButton(toggle, true)
    }

    fun setEnabled(enabled: Boolean) {
        toggle.isEnabled = enabled
    }

    fun setPartial(text: String) {
        partial.text = text.takeLast(MAX_CHARS)
        partial.visibility = if (text.isBlank()) View.GONE else View.VISIBLE
    }

    fun commit(text: String) {
        finalText = listOf(finalText, text).filter { it.isNotBlank() }.joinToString("\n").takeLast(MAX_CHARS)
        transcript.text = finalText
        history.visibility = View.VISIBLE
        history.post { history.scrollTo(0, transcript.height) }
        setPartial("")
    }

    companion object {
        private const val MAX_CHARS = 6000
    }
}
