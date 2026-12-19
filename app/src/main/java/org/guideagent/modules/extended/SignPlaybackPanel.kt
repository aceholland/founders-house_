package org.guideagent.modules.extended

import android.text.InputFilter
import android.view.View
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.Spinner
import org.guideagent.modules.sign.SignTemplateStore
import org.guideagent.modules.sign.signLabelKey
import org.guideagent.ui.ToolActivity

internal fun buildSignPlaybackPanel(host: ToolActivity): LinearLayout {
    val ui = host.ui
    val root = ui.column()
    val stored = SignTemplateStore(host).load()
    val known = stored.orEmpty()
    val caption = textField(host, "Enter or paste a taught phrase", multiline = true).apply {
        filters = arrayOf(InputFilter.LengthFilter(240))
        isSaveEnabled = false
    }
    val skeleton = SignSkeletonView(host, ui.primary, ui.accent, ui.warning).apply {
        background = ui.surface(ui.neutral, ui.border)
        contentDescription = "Estimated three-dimensional hand and upper-body skeleton playback"
    }
    val status = ui.label("Choose a taught phrase to begin.", 18, ui.secondary)
    val chooser = Spinner(host, Spinner.MODE_DROPDOWN).apply {
        contentDescription = "Choose a taught phrase"
        minimumHeight = ui.dp(56)
        adapter = ArrayAdapter(host, android.R.layout.simple_spinner_item,
            listOf("Choose a taught phrase") + known.map { it.label }).apply {
            setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        }
        onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                if (position > 0) caption.setText(known[position - 1].label)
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
        addView(ui.label("Learned sign playback", 23, ui.primary, true))
        addView(ui.label("Play the exact meaning of an enrolled phrase using its saved hand and torso trajectory. Estimated depth can be viewed from different angles. Facial expressions and sentence-level translation are outside this representation.", 18, ui.primary))
        addView(chooser)
        addView(caption)
        addView(ui.button("Use a short spoken caption", false) {
            skeleton.stop()
            host.listenTranscript { text ->
                caption.setText(text)
                host.result(text, speak = false)
                status.text = "Review the caption, then play if it matches a taught phrase."
            }
        })
        addView(ui.button("Play taught phrase", true) {
            val key = signLabelKey(caption.text.toString())
            val learned = known.firstOrNull { signLabelKey(it.label) == key }
            if (learned == null) {
                skeleton.clear()
                val message = if (stored == null) "Saved sign templates are unavailable."
                    else "No taught sign matches that exact phrase. Teach it in Communication first."
                status.text = message
                host.result(message, speak = false)
            } else {
                status.text = "Playing ${learned.label}"
                skeleton.contentDescription = "Three-dimensional skeleton playback for ${learned.label}"
                skeleton.play(learned.examples.first()) {
                    status.text = "Playback finished. Tap Play to repeat."
                    host.status("Sign playback finished.")
                }
                host.result("Playing taught phrase ${learned.label}.", speak = false)
            }
        })
        addView(ui.button("Stop playback", false) {
            skeleton.stop()
            status.text = "Playback stopped."
            host.status("Sign playback stopped.")
        })
        addView(skeleton, LinearLayout.LayoutParams(-1, ui.dp(280)))
        addView(status)
        addView(ui.label("Change viewing angle", 18, ui.primary))
        addView(angle)
    })
    if (known.isEmpty()) {
        root.addView(ui.label(if (stored == null) "Saved sign templates could not be read."
            else "Teach a sign phrase in Communication to make it available here.", 18, ui.secondary))
    }
    host.addCleanup { skeleton.stop() }
    return root
}
