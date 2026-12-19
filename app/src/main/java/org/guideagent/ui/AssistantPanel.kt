package org.guideagent.ui

import android.content.Context
import android.text.InputFilter
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import org.guideagent.R
import org.guideagent.assistant.AssistantLanguage
import org.guideagent.assistant.AssistantMessage
import org.guideagent.assistant.MessageRole
import org.guideagent.assistant.RECENT_MESSAGE_LIMIT
import org.guideagent.assistant.RequestSource
import org.guideagent.core.AssistancePersonalization
import org.guideagent.core.AdditionalTool
import org.guideagent.core.AssistanceNeed
import org.guideagent.core.AssistantInput
import org.guideagent.core.Haptic
import org.guideagent.core.GuideAid
import org.guideagent.core.Profile

/** Bounded conversation view backed by the local assistant and its accessible composer. */
internal class AssistantPanel(
    private val context: Context,
    private val ui: GuideUi,
    private val onSend: (String, RequestSource) -> Unit,
    onVoice: () -> Unit,
    onCaptions: () -> Unit,
    private val pinComposer: Boolean,
    onTouchCue: (Haptic) -> Boolean,
    hasVibrator: Boolean,
    onPersonalize: () -> Unit
) {
    val view = ui.column()
    private val scroll = ScrollView(context).apply { isFillViewport = true }
    private val content = ui.column()
    private val summary = ui.label("", 17, ui.secondary).apply {
        setPadding(0, ui.dp(2), 0, ui.dp(2))
    }
    private val recommendationsHeading = ui.label("Recommended requests", 22, ui.primary, true).apply {
        setPadding(0, ui.dp(2), 0, ui.dp(2))
    }
    private val recommendations = ui.column()
    private val tactile = TactilePanel(context, ui, onSend, onTouchCue, hasVibrator)
    val captions = LiveCaptionsPanel(ui, onCaptions)
    private val messages = ui.column()
    private val busy = ui.label("", 16, ui.secondary).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        visibility = View.GONE
        background = ui.surface(ui.neutral, radius = 16)
        setPadding(ui.dp(12), ui.dp(8), ui.dp(12), ui.dp(8))
    }
    private val composer = ui.column()
    private val input = EditText(context).apply {
        textSize = 18f
        hint = "Ask Guide Agent"
        setTextColor(ui.primary)
        setHintTextColor(ui.secondary)
        minimumHeight = ui.dp(56)
        maxLines = 3
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        imeOptions = EditorInfo.IME_ACTION_SEND
        filters = arrayOf(InputFilter.LengthFilter(240))
        setPadding(ui.dp(14), ui.dp(10), ui.dp(14), ui.dp(10))
        background = ui.surface(ui.neutral, ui.border, radius = 18)
    }
    private val sendButton = ui.button("Send", true, ::sendTypedRequest).apply {
        gravity = Gravity.CENTER
        textSize = 16f
        setPadding(ui.dp(12), ui.dp(10), ui.dp(12), ui.dp(10))
        contentDescription = "Send assistant request"
    }
    private val textRow = LinearLayout(context).apply {
        gravity = Gravity.CENTER_VERTICAL
        addView(input, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        addView(sendButton, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginStart = ui.dp(6) })
    }
    private val voiceButton = ui.button("Speak a request", false, onVoice).apply {
        gravity = Gravity.CENTER
    }
    private val voiceNote = ui.label("", 15, ui.secondary).apply {
        setPadding(ui.dp(2), ui.dp(2), ui.dp(2), ui.dp(2))
    }
    private var lastNeeds: Set<AssistanceNeed>? = null
    private var lastLanguage: String? = null
    private var lastGuideAid: GuideAid? = null
    private var lastInput: AssistantInput? = null
    private var activeAction: Button? = null
    private var listening = false
    private var lastSource: RequestSource? = null

    init {
        tactile.view.visibility = View.GONE
        ui.addBlock(content, tactile.view, gap = 4)
        val hero = ui.heroCard().apply {
            setPadding(ui.dp(18), ui.dp(12), ui.dp(18), ui.dp(12))
            addView(ui.label("How can I help?", 32, ui.primary, true).apply {
                setPadding(0, ui.dp(2), 0, ui.dp(2))
            })
            addView(summary)
            addView(ui.button("Personalize assistance", true, onPersonalize).apply {
                textSize = 16f
                minHeight = ui.dp(48)
                minimumHeight = ui.dp(48)
                gravity = Gravity.CENTER
                layoutParams = LinearLayout.LayoutParams(-2, -2).apply { topMargin = ui.dp(4) }
            })
        }
        ui.addBlock(content, hero, gap = 4)
        content.addView(recommendationsHeading)
        content.addView(recommendations)
        ui.addBlock(content, captions.view, gap = 6)
        content.addView(ui.button("More assistance tools", false) {
            onSend(AdditionalTool.HUB.request, RequestSource.SUGGESTION)
        }.apply { ui.setButtonIcon(this, R.drawable.ic_chevron, ui.primary) })
        content.addView(messages)
        ui.addBlock(content, busy, gap = 5)
        composer.background = ui.surface(ui.panel, ui.divider, radius = 24)
        composer.setPadding(ui.dp(9), ui.dp(5), ui.dp(9), ui.dp(5))
        if (!pinComposer) ui.addBlock(content, composer, gap = 6)
        scroll.addView(content)
        view.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
        if (pinComposer) view.addView(composer, LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT))
        input.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_SEND) { sendTypedRequest(); true } else false
        }
    }

    fun updateProfile(profile: Profile) {
        val hapticFirst = profile.assistantInput == AssistantInput.HAPTIC_FIRST
        val resetSelection = hapticFirst &&
            (lastInput != AssistantInput.HAPTIC_FIRST || profile.assistanceNeeds != lastNeeds)
        tactile.view.visibility = if (hapticFirst) View.VISIBLE else View.GONE
        tactile.updateProfile(profile, resetSelection)
        if (profile.assistanceNeeds != lastNeeds || profile.language != lastLanguage || profile.guideAid != lastGuideAid) {
            lastNeeds = profile.assistanceNeeds.toSet()
            lastLanguage = profile.language
            lastGuideAid = profile.guideAid
            summary.text = AssistancePersonalization.summary(profile)
            recommendationsHeading.text = if (profile.assistanceNeeds.isEmpty()) "Explore your tools" else "Recommended for your needs"
            recommendations.removeAllViews()
            AssistancePersonalization.recommendedModes(profile).forEach { mode ->
                val prompt = AssistantLanguage.prompt(profile, mode)
                recommendations.addView(ui.toolButton(mode, prompt, ui.modeDetail(mode)) {
                    onSend(prompt, RequestSource.SUGGESTION)
                })
            }
            if (AssistanceNeed.VISION in profile.assistanceNeeds) {
                recommendations.addView(ui.button("Voice workflows", false) {
                    onSend(AdditionalTool.VOICE_WORKFLOW.request, RequestSource.SUGGESTION)
                }.apply { ui.styleRoseButton(this) })
            }
        }
        if (profile.assistantInput != lastInput) {
            lastInput = profile.assistantInput
            composer.removeAllViews()
            val voiceFirst = profile.assistantInput == AssistantInput.VOICE_FIRST
            styleVoiceButton()
            ui.styleButton(sendButton, !voiceFirst)
            ui.setButtonIcon(sendButton, R.drawable.ic_send, if (voiceFirst) ui.primary else ui.panel, 20)
            if (voiceFirst) {
                composer.addView(voiceButton)
                composer.addView(textRow)
            } else {
                composer.addView(textRow)
                composer.addView(voiceButton)
            }
            composer.addView(voiceNote)
            if (pinComposer) {
                (composer.parent as? ViewGroup)?.removeView(composer)
                if (hapticFirst) ui.addBlock(content, composer, gap = 6)
                else view.addView(composer, LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT))
            }
            if (hapticFirst) {
                lastSource = RequestSource.TACTILE
                scroll.post { scroll.scrollTo(0, 0) }
            }
        }
    }

    fun updateVoice(active: Boolean, note: String) {
        listening = active
        voiceButton.text = if (active) "Cancel voice request" else "Speak a request"
        styleVoiceButton()
        voiceNote.text = note
        voiceNote.visibility = if (note.isBlank()) View.GONE else View.VISIBLE
    }

    private fun styleVoiceButton() {
        when {
            listening -> ui.styleButton(voiceButton, true)
            lastInput == AssistantInput.VOICE_FIRST -> ui.styleRoseButton(voiceButton)
            else -> ui.styleButton(voiceButton, false)
        }
        ui.setButtonIcon(voiceButton, if (listening) R.drawable.ic_stop else R.drawable.ic_mic,
            if (listening) ui.panel else ui.primary)
    }

    fun setBusy(interpreting: Boolean) {
        busy.text = if (interpreting) "Understanding your request on-device…" else ""
        busy.visibility = if (interpreting) View.VISIBLE else View.GONE
    }

    fun addUserMessage(text: String, source: RequestSource) {
        lastSource = source
        appendMessage("You", text, true)
    }

    fun addReply(text: String, actionLabel: String? = null, action: (() -> Unit)? = null) {
        val bubble = appendMessage("Guide Agent", text, false)
        if (actionLabel != null && action != null) {
            clearAction()
            val button = ui.button(actionLabel, true, action)
            bubble.addView(button)
            activeAction = button
        }
        scrollToLatest()
    }

    fun restoreMessages(history: List<AssistantMessage>) {
        history.takeLast(RECENT_MESSAGE_LIMIT).forEach { message ->
            val fromUser = message.role == MessageRole.USER
            appendMessage(if (fromUser) "You" else "Guide Agent", message.text, fromUser, live = false)
        }
    }

    fun clearMessages() {
        clearAction()
        messages.removeAllViews()
    }

    fun showTouchControls() {
        if (lastInput == AssistantInput.HAPTIC_FIRST) scroll.post { scroll.scrollTo(0, 0) }
    }

    fun showCaptions() {
        scroll.post { scroll.smoothScrollTo(0, captions.view.top) }
    }

    fun clearAction() {
        activeAction?.let { (it.parent as? ViewGroup)?.removeView(it) }
        activeAction = null
    }

    private fun sendTypedRequest() {
        val request = input.text.toString().trim()
        if (request.isEmpty()) return
        input.text.clear()
        hideKeyboard()
        onSend(request, RequestSource.TEXT)
    }

    fun hideKeyboard() {
        context.getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(input.windowToken, 0)
        input.clearFocus()
    }

    private fun appendMessage(sender: String, message: String, fromUser: Boolean,
                              live: Boolean = true): LinearLayout {
        val bubble = ui.column().apply {
            background = ui.surface(if (fromUser) ui.roseLight else ui.panel, ui.divider, radius = 20)
            setPadding(ui.dp(15), ui.dp(10), ui.dp(15), ui.dp(10))
            addView(ui.label(sender, 15, if (fromUser) ui.primary else ui.accent))
            addView(ui.label(message, 19, ui.primary).apply {
                if (!fromUser && live) accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            })
        }
        if (messages.childCount >= RECENT_MESSAGE_LIMIT) messages.removeViewAt(0)
        messages.addView(bubble, LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = ui.dp(9)
            if (fromUser) marginStart = ui.dp(22) else marginEnd = ui.dp(22)
        })
        if (live) scrollToLatest()
        return bubble
    }

    private fun scrollToLatest() {
        if (lastInput == AssistantInput.HAPTIC_FIRST && lastSource == RequestSource.TACTILE) return
        scroll.post { scroll.smoothScrollTo(0, content.height) }
    }
}
