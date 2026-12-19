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
    val view = ui.card()
    private val modes = listOf(Mode.GUIDE, Mode.SOUND, Mode.CONTROL)
    private var profile = Profile()
    private var selected = Mode.GUIDE
    private var activeMode = Mode.IDLE
    private val selection = ui.label("", 20, ui.primary, true).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val information = ui.label("", 16, ui.secondary)
    private val start = actionButton("Start selected tool") {
        send(AssistantLanguage.prompt(profile, selected))
    }
    private val stop = ui.button("Stop assistance", true) {
        send(AssistantLanguage.prompt(profile, Mode.IDLE))
    }.apply { gravity = Gravity.CENTER }

    init {
        view.addView(ui.label("Touch and vibration", 26, ui.primary, true))
        view.addView(selection)
        val selectRow = LinearLayout(context).apply {
            isBaselineAligned = false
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
            isBaselineAligned = false
            ui.styleRoseButton(start)
            addAction(start)
            addAction(actionButton("Repeat alert") { send("Repeat alert") })
        }
        view.addView(requestRow)
        view.addView(stop)
        view.addView(information)
        updateSelection()
    }

    fun updateProfile(updated: Profile, resetSelection: Boolean) {
        profile = updated
        if (resetSelection) selected = AssistancePersonalization.recommendedModes(profile).first()
        updateInformation()
        updateSelection()
    }

    fun setActiveMode(mode: Mode) {
        activeMode = mode
        stop.visibility = if (mode == Mode.IDLE) View.GONE else View.VISIBLE
        updateSelection()
    }

    private fun updateInformation() {
        information.visibility = if (hasVibrator && profile.vibration) View.GONE else View.VISIBLE
        if (information.visibility == View.VISIBLE) information.setText(
            if (!hasVibrator) R.string.tactile_no_vibrator else R.string.tactile_vibration_off)
    }

    private fun updateSelection() {
        val title = ui.modeTitle(selected)
        val selectedText = context.getString(R.string.tactile_selected_tool, title)
        if (selection.text.toString() != selectedText) selection.text = selectedText
        if (activeMode == selected) {
            start.text = "Check $title status"
            start.contentDescription = start.text
        } else {
            start.text = context.getString(R.string.tactile_start_tool, title)
            start.contentDescription = context.getString(R.string.tactile_start_description, title)
        }
    }

    private fun showBlocked() {
        information.visibility = View.VISIBLE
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
        val stacked = resources.configuration.fontScale >= 1.3f
        if (stacked) orientation = LinearLayout.VERTICAL
        val params = if (stacked) LinearLayout.LayoutParams(-1, -2) else LinearLayout.LayoutParams(0, -2, 1f)
        addView(button, params.apply {
            setMargins(ui.dp(3), ui.dp(3), ui.dp(3), ui.dp(3))
        })
    }
}
