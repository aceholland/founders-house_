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
        ui.needCheckBox(need.mode, need.title, when (need) {
            AssistanceNeed.VISION -> "Obstacles, direction and distance"
            AssistanceNeed.HEARING -> "Sirens, horns and other sounds"
            AssistanceNeed.MOBILITY -> "Head pointer and facial gestures"
        }, need in initial.assistanceNeeds)
    }
    private val suggested = ui.checkBox("Apply recommended feedback and interaction preferences", suggestDefaults)
    private val preview = ui.label("", 17, ui.accent)
    private var suggestionEdited = false
    private var updatingSuggestion = false

    init {
        view.addView(ui.label("Choose your assistance", 24, ui.primary, true))
        view.addView(ui.label("Choose any combination. Select Vision and Hearing together for deafblind assistance. You can change your choices later.", 18, ui.secondary))
        choices.forEach { (need, choice) ->
            view.addView(choice)
            choice.setOnCheckedChangeListener { _, _ ->
                ui.styleNeed(choice, need.mode)
                if (!suggestionEdited) {
                    updatingSuggestion = true
                    suggested.isChecked = suggestDefaults || selectedNeeds() != initial.assistanceNeeds
                    updatingSuggestion = false
                }
                updatePreview()
            }
        }
        view.addView(suggested)
        suggested.setOnCheckedChangeListener { _, _ ->
            if (!updatingSuggestion) suggestionEdited = true
            updatePreview()
        }
        val previewCard = ui.card(ui.roseLight, ui.divider, padding = 14)
        previewCard.addView(preview)
        ui.addBlock(view, previewCard)
        updatePreview()
    }

    private fun selectedNeeds(): Set<AssistanceNeed> = choices.filterValues { it.isChecked }.keys

    fun selectedProfile(): Profile = AssistancePersonalization.apply(initial, selectedNeeds(), suggested.isChecked)

    private fun updatePreview() {
        val profile = selectedProfile()
        val channels = buildList {
            if (profile.speech) add("Speech")
            if (profile.vibration) add("Vibration")
            if (profile.largeText) add("Large text")
        }
        val description = if (profile.assistantInput == AssistantInput.HAPTIC_FIRST)
            R.string.personalization_haptic_preview else R.string.personalization_preview
        preview.text = context.getString(description, channels.joinToString(" · "), profile.assistantInput.title)
    }
}
