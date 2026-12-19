package org.guideagent.ui

import android.content.Context
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import org.guideagent.R
import org.guideagent.assistant.AssistantLanguage
import org.guideagent.assistant.RequestSource
import org.guideagent.core.AssistancePersonalization
import org.guideagent.core.Haptic
import org.guideagent.core.Mode
import org.guideagent.core.Profile

/** A predictable touch menu for users who prefer vibration and simple explicit actions. */
internal class TactilePanel(
    private val context: Context,
    private val ui: GuideUi,
    private val onRequest: (String, RequestSource) -> Unit,
    private val onCue: (Haptic) -> Boolean,
    private val hasVibrator: Boolean
) {
    val view = ui.card(ui.roseLight)
    private val modes = listOf(Mode.GUIDE, Mode.SOUND, Mode.CONTROL)
    private var profile = Profile()
    private var selected = Mode.GUIDE
    private val selection = ui.label("", 20, ui.primary, true).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val information = ui.label("", 16, ui.secondary)
    private val start = actionButton("Start selected tool") {
        send(AssistantLanguage.prompt(profile, selected))
    }

    init {
        view.addView(ui.label("Touch and vibration", 26, ui.primary, true))
        view.addView(selection)
        val selectRow = LinearLayout(context).apply {
            addAction(actionButton("Next tool") {
                val next = modes[(modes.indexOf(selected) + 1) % modes.size]
                if (onCue(Haptic.modeCue(next))) {
                    selected = next
                    updateInformation()
                    updateSelection()
                } else showBlocked()
            })
            addAction(actionButton("Feel selection") {
                if (onCue(Haptic.modeCue(selected))) updateInformation() else showBlocked()
            })
        }
        view.addView(selectRow)
        val requestRow = LinearLayout(context).apply {
            ui.styleRoseButton(start)
            addAction(start)
            addAction(actionButton("Repeat alert") { send("Repeat alert") })
        }
        view.addView(requestRow)
        view.addView(ui.button("Stop assistance", true) {
            send(AssistantLanguage.prompt(profile, Mode.IDLE))
        }.apply { gravity = Gravity.CENTER })
        view.addView(information)
        view.addView(ui.label("Touch cues start with two quick pulses and a pause. Then one pulse indicates Guide, two indicate Sound and three indicate Control. One long pulse means paused, two longer pulses mean attention is needed. Repeat alert replays a current hazard vibration or reports the active mode or paused state.", 16, ui.secondary))
        updateSelection()
    }

    fun updateProfile(updated: Profile, resetSelection: Boolean) {
        profile = updated
        if (resetSelection) selected = AssistancePersonalization.recommendedModes(profile).first()
        updateInformation()
        updateSelection()
    }

    private fun updateInformation() {
        information.setText(when {
            !hasVibrator -> R.string.tactile_no_vibrator
            !profile.vibration -> R.string.tactile_vibration_off
            else -> R.string.tactile_priority
        })
    }

    private fun updateSelection() {
        val title = ui.modeTitle(selected)
        val selectedText = context.getString(R.string.tactile_selected_tool, title)
        if (selection.text.toString() != selectedText) selection.text = selectedText
        start.text = context.getString(R.string.tactile_start_tool, title)
        start.contentDescription = context.getString(R.string.tactile_start_description, title)
    }

    private fun showBlocked() {
        information.setText(R.string.tactile_blocked)
    }

    private fun send(text: String) {
        updateInformation()
        onRequest(text, RequestSource.TACTILE)
    }

    private fun actionButton(title: String, action: () -> Unit) = ui.button(title, false, action).apply {
        gravity = Gravity.CENTER
        minHeight = ui.dp(64)
        minimumHeight = ui.dp(64)
    }

    private fun LinearLayout.addAction(button: Button) {
        addView(button, LinearLayout.LayoutParams(0, -2, 1f).apply {
            setMargins(ui.dp(3), ui.dp(3), ui.dp(3), ui.dp(3))
        })
    }
}
