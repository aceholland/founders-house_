package org.guideagent.modules.extended

import android.Manifest
import android.widget.LinearLayout
import org.guideagent.ui.ToolActivity

internal fun buildSocialPanel(host: ToolActivity): LinearLayout = SocialPanel(host).view

private class SocialPanel(private val host: ToolActivity) {
    private val ui = host.ui
    val view = ui.column()
    private val front = ui.checkBox("Use front camera", false)
    private val spoken = ui.checkBox("Speak the cue description", false)
    private val vibrate = ui.checkBox("Vibrate face presence", false).apply {
        isEnabled = host.runtime.hasVibrator()
    }
    private val scanButton = ui.button("Start cue scan", true, ::startScan)
    private var cueBusy = false
    private var knownExclusive = false
    private val knownPeople = KnownPeoplePanel(host, { front.isChecked }) { active ->
        knownExclusive = active
        updateCameraControls()
    }
    private val capture = SingleFrameCapture(
        host,
        onBusy = { busy ->
            cueBusy = busy
            scanButton.text = if (busy) "Cancel cue scan" else "Start cue scan"
            knownPeople.setCueBusy(busy)
            updateCameraControls()
            if (busy) {
                host.clearResult()
                host.runtime.cancelAssistantSpeech()
            } else host.status("Camera off.")
        },
        onResult = { result: Result<SocialCueReading> ->
            result.fold(onSuccess = { reading ->
                val description = reading.description()
                host.result(description, speak = false)
                host.status("Cue scan complete. Camera off.")
                if (spoken.isChecked) host.speak(description)
                if (vibrate.isChecked) host.pulse(if (reading.faceDetected) 260L else 80L)
            }, onFailure = {
                host.result("Cue scan unavailable.", speak = false)
                host.status("Check camera access and try again.")
            })
        },
        analyze = { bitmap -> detectSocialCues(host, bitmap) }
    )

    init {
        view.addView(ui.label("With the person's awareness, point the rear camera at their face. The scan describes visible facial shapes such as a smile-like mouth, lifted brow or open mouth.", 18, ui.secondary))
        view.addView(front)
        view.addView(spoken)
        view.addView(vibrate)
        view.addView(ui.label(if (vibrate.isEnabled)
            "A short pulse means no face detected. A longer pulse means a face was detected."
            else "Vibration unavailable on this phone.", 16, ui.secondary))
        view.addView(scanButton)
        view.addView(ui.label("Each scan ends automatically. Images and cue observations are temporary.", 16, ui.secondary))
        ui.addBlock(view, knownPeople.view)
        host.addCleanup { host.clearResult() }
    }

    private fun updateCameraControls() {
        scanButton.isEnabled = !knownExclusive
        front.isEnabled = !cueBusy && !knownExclusive
    }

    private fun startScan() {
        if (knownExclusive) return
        if (capture.running) {
            capture.cancel()
            host.result("Cue scan cancelled.", speak = false)
            host.status("Cue scan cancelled.")
            return
        }
        host.withPermission(Manifest.permission.CAMERA) {
            host.status("Capturing one face cue image.")
            capture.start(front = front.isChecked)
        }
    }
}
