package org.guideagent.ui

import android.content.Context
import org.guideagent.R

import org.guideagent.core.AssistanceNeed
import org.guideagent.core.AssistancePersonalization
import org.guideagent.core.AssistantInput
import org.guideagent.core.Profile

/** A private, multi-select preference form, shared by onboarding and settings. */
internal class PersonalizationForm(
    private val context: Context,
    private val ui: GuideUi,
    private val initial: Profile,
    suggestDefaults: Boolean
) {
    val view = ui.column()
    private val choices = AssistanceNeed.entries.associateWith { need ->
        ui.checkBox(when (need) {
            AssistanceNeed.VISION -> "Vision assistance — obstacles, direction and distance"
            AssistanceNeed.HEARING -> "Hearing assistance — sirens, horns and other sounds"
            AssistanceNeed.MOBILITY -> "Hands-free assistance — head pointer and facial gestures"
        }, need in initial.assistanceNeeds)
    }
    private val suggested = ui.checkBox("Apply recommended feedback and interaction preferences", suggestDefaults)
    private val preview = ui.label("", 17, ui.accent)

    init {
        view.addView(ui.label("What kind of help would you like?", 24, ui.primary, true))
        view.addView(ui.label("Choose any combination. You can access every tool and change your choices later.", 18, ui.secondary))
        choices.values.forEach { choice ->
            view.addView(choice)
            choice.setOnCheckedChangeListener { _, _ -> updatePreview() }
        }
        view.addView(suggested)
        suggested.setOnCheckedChangeListener { _, _ -> updatePreview() }
        view.addView(preview)
        updatePreview()
    }

    fun selectedProfile(): Profile = AssistancePersonalization.apply(initial,
        choices.filterValues { it.isChecked }.keys, suggested.isChecked)

    private fun updatePreview() {
        val profile = selectedProfile()
        val channels = buildList {
            if (profile.speech) add("Speech")
            if (profile.vibration) add("Vibration")
            if (profile.largeText) add("Large text")
        }
        val input = if (profile.assistantInput == AssistantInput.VOICE_FIRST) "Voice first" else "Text first"
        preview.text = context.getString(R.string.personalization_preview, channels.joinToString(" · "), input)
    }
}
