package org.guideagent.ui

import android.content.Context
import android.view.View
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
        ui.checkBox(need.title, need in initial.assistanceNeeds)
    }
    private val suggested = ui.checkBox("Use suggested settings", suggestDefaults)
    private val preview = ui.label("", 17, ui.secondary).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private var suggestionEdited = false
    private var updatingSuggestion = false

    init {
        view.addView(ui.label("Choose any that fit. For deafblind support, choose Vision and Hearing together. All tools stay available.", 18, ui.secondary))
        choices.values.forEach { choice ->
            view.addView(choice)
            choice.setOnCheckedChangeListener { _, _ ->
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
        view.addView(preview)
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
