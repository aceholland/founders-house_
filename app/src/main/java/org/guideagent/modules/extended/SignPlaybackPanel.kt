package org.guideagent.modules.extended

import android.text.InputFilter
import android.view.View
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.Spinner
import org.guideagent.modules.sign.ReferenceSignLibrary
import org.guideagent.modules.sign.SignTemplateStore
import org.guideagent.modules.sign.signLabelKey
import org.guideagent.ui.ToolActivity

internal fun buildSignPlaybackPanel(host: ToolActivity): LinearLayout {
    val ui = host.ui
    val root = ui.column()
    val stored = SignTemplateStore(host).load()
    val known = stored.orEmpty()
    val reference = ReferenceSignLibrary.load(host)
    var referenceIndex = playbackReferences(host)
    fun choicesNow() = (known.map { it.label } + referenceIndex.values.map { it.label }).distinctBy(::signLabelKey)
    var choices = choicesNow()
    val caption = textField(host, "Type a phrase or select one above").apply {
        filters = arrayOf(InputFilter.LengthFilter(240))
        isSaveEnabled = false
    }
    val skeleton = SignSkeletonView(host, ui.primary, ui.accent, ui.warning).apply {
        background = ui.surface(ui.neutral, ui.border)
        contentDescription = "Estimated three-dimensional hand and upper-body skeleton playback"
    }
    val referenceVideo = LocalMediaView(host).apply {
        contentDescription = "Selected phrase video"
        visibility = View.GONE
        setMuted(true)
    }
    val mediaPanel = CaptionedMediaPanel(host) {
        skeleton.stop()
        referenceVideo.clear()
        skeleton.visibility = View.GONE
        referenceVideo.visibility = View.GONE
    }
    val status = ui.label("", 18, ui.secondary)
    val chooser = Spinner(host, Spinner.MODE_DROPDOWN).apply {
        contentDescription = "Choose a taught phrase or reference video"
        minimumHeight = ui.dp(56)
        adapter = ArrayAdapter(host, android.R.layout.simple_spinner_item,
            listOf("Choose a phrase or reference") + choices).apply {
            setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        }
        onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                if (position > 0) caption.setText(choices[position - 1])
            }
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }
    }
    val angle = SeekBar(host).apply {
        max = 90
        progress = 63
        minimumHeight = ui.dp(48)
        contentDescription = "Skeleton viewpoint angle"
        setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(bar: SeekBar?, progress: Int, fromUser: Boolean) {
                skeleton.setViewAngle(progress - 45f)
            }
            override fun onStartTrackingTouch(bar: SeekBar?) = Unit
            override fun onStopTrackingTouch(bar: SeekBar?) = Unit
        })
    }
    ui.addBlock(root, ui.card(ui.blue, ui.divider).apply {
        addView(chooser)
        addView(caption)
        addView(ui.button("Use a short spoken caption", false) {
            mediaPanel.stop()
            skeleton.stop()
            referenceVideo.clear()
            host.listenTranscript { text ->
                caption.setText(text)
                host.result(text, speak = false)
                status.text = "Review the caption, then play if it matches a taught or reference phrase."
            }
        })
        addView(ui.button("Play matching sign", true) {
            mediaPanel.stop()
            skeleton.clear()
            referenceVideo.clear()
            referenceVideo.visibility = View.GONE
            skeleton.visibility = View.VISIBLE
            val key = signLabelKey(caption.text.toString())
            val learned = known.firstOrNull { signLabelKey(it.label) == key }
            val example = referenceIndex[key]
            if (learned == null && example == null) {
                skeleton.visibility = View.GONE
                val message = "Choose an available sign from the list, or teach this phrase in Sign and speak."
                status.text = message
                host.result(message, speak = false)
            } else if (learned != null) {
                status.text = "Playing ${learned.label}"
                skeleton.contentDescription = "Three-dimensional skeleton playback for ${learned.label}"
                skeleton.play(learned.examples.first()) {
                    status.text = "Playback finished. Tap Play to repeat."
                    host.status("Sign playback finished.")
                }
                host.result("Playing taught phrase ${learned.label}.", speak = false)
                host.bringIntoView(skeleton)
            } else if (example != null) {
                skeleton.visibility = View.GONE
                referenceVideo.visibility = View.VISIBLE
                status.text = "Playing ${example.sourceTitle} for ${example.label}"
                referenceVideo.loadSign(example, onEnd = {
                    status.text = "Reference finished. Tap Play to repeat."
                }, onError = { status.text = "The reference video could not be played." })
                host.result("${example.sourceTitle} for ${example.label}.", speak = false)
                host.bringIntoView(referenceVideo)
            }
        })
        addView(ui.button("Stop playback", false) {
            mediaPanel.stop()
            skeleton.stop()
            skeleton.visibility = View.GONE
            referenceVideo.clear()
            referenceVideo.visibility = View.GONE
            status.text = "Playback stopped."
            host.status("Sign playback stopped.")
        })
        addView(skeleton, LinearLayout.LayoutParams(-1, ui.dp(280)))
        skeleton.visibility = View.GONE
        addView(referenceVideo, LinearLayout.LayoutParams(-1, ui.dp(280)))
        addView(status)
        if (known.isNotEmpty()) {
            addView(ui.label("Change skeleton viewing angle", 18, ui.primary))
            addView(angle)
        }
        if (reference.isNotEmpty()) addView(ui.label(ReferenceSignLibrary.CREDIT, 14, ui.secondary))
    })
    if (stored == null) root.addView(ui.label("Saved sign templates could not be read.", 18, ui.secondary))
    ui.addBlock(root, mediaPanel.view)
    host.addOptions(root, "personal phrase videos", personalSignVideoPanel(host) {
        referenceIndex = playbackReferences(host)
        choices = choicesNow()
        chooser.adapter = ArrayAdapter(host, android.R.layout.simple_spinner_dropdown_item, listOf("Choose a phrase or reference") + choices)
        mediaPanel.refreshReferences()
        referenceVideo.clear()
    })
    host.addCleanup { skeleton.stop(); referenceVideo.clear() }
    return root
}
