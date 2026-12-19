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
import org.guideagent.assistant.AssistantLanguage
import org.guideagent.core.AssistancePersonalization
import org.guideagent.core.AssistanceNeed
import org.guideagent.core.AssistantInput
import org.guideagent.core.Mode
import org.guideagent.core.Profile

/** Bounded, in-memory assistant conversation with a persistent accessible composer. */
internal class AssistantPanel(
    private val context: Context,
    private val ui: GuideUi,
    private val onSend: (String) -> Unit,
    onVoice: () -> Unit,
    onPersonalize: () -> Unit
) {
    val view = ui.column()
    private val scroll = ScrollView(context).apply { isFillViewport = true }
    private val content = ui.column()
    private val summary = ui.label("", 17, ui.secondary)
    private val recommendationsHeading = ui.label("Recommended requests", 20, ui.primary, true)
    private val recommendations = ui.column()
    private val messages = ui.column()
    private val busy = ui.label("", 16, ui.secondary).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        visibility = View.GONE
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
        background = ui.surface(ui.panel, ui.border)
    }
    private val sendButton = ui.button("Send", true, ::sendTypedRequest).apply {
        gravity = Gravity.CENTER
        contentDescription = "Send assistant request"
    }
    private val textRow = LinearLayout(context).apply {
        gravity = Gravity.CENTER_VERTICAL
        addView(input, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        addView(sendButton, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginStart = ui.dp(6) })
    }
    private val voiceButton = ui.button("Speak a request", false, onVoice)
    private val voiceNote = ui.label("", 15, ui.secondary)
    private var lastNeeds: Set<AssistanceNeed>? = null
    private var lastLanguage: String? = null
    private var lastInput: AssistantInput? = null
    private var activeAction: Button? = null

    init {
        content.addView(ui.label("How can I help?", 26, ui.primary, true))
        content.addView(summary)
        content.addView(ui.button("Personalize assistance", false, onPersonalize))
        content.addView(recommendationsHeading)
        content.addView(recommendations)
        content.addView(messages)
        content.addView(busy)
        scroll.addView(content)
        view.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
        composer.setPadding(0, ui.dp(4), 0, 0)
        view.addView(composer, LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT))
        input.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_SEND) { sendTypedRequest(); true } else false
        }
    }

    fun updateProfile(profile: Profile) {
        if (profile.assistanceNeeds != lastNeeds || profile.language != lastLanguage) {
            lastNeeds = profile.assistanceNeeds.toSet()
            lastLanguage = profile.language
            summary.text = AssistancePersonalization.summary(profile)
            recommendationsHeading.text = if (profile.assistanceNeeds.isEmpty()) "Try a request" else "Recommended for your needs"
            recommendations.removeAllViews()
            AssistancePersonalization.recommendedModes(profile).forEach { mode ->
                val prompt = AssistantLanguage.prompt(profile, mode)
                recommendations.addView(ui.button(prompt, true) { onSend(prompt) })
            }
        }
        if (profile.assistantInput != lastInput) {
            lastInput = profile.assistantInput
            composer.removeAllViews()
            val voiceFirst = profile.assistantInput == AssistantInput.VOICE_FIRST
            ui.styleButton(voiceButton, voiceFirst)
            ui.styleButton(sendButton, !voiceFirst)
            if (voiceFirst) {
                composer.addView(voiceButton)
                composer.addView(textRow)
            } else {
                composer.addView(textRow)
                composer.addView(voiceButton)
            }
            composer.addView(voiceNote)
        }
    }

    fun updateVoice(active: Boolean, note: String) {
        voiceButton.text = if (active) "Cancel voice request" else "Speak a request"
        voiceNote.text = note
        voiceNote.visibility = if (note.isBlank()) View.GONE else View.VISIBLE
    }

    fun setBusy(interpreting: Boolean) {
        busy.text = if (interpreting) "Understanding your request on-device…" else ""
        busy.visibility = if (interpreting) View.VISIBLE else View.GONE
    }

    fun addUserMessage(text: String) = appendMessage("You", text, true)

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

    fun clearAction() {
        activeAction?.let { (it.parent as? ViewGroup)?.removeView(it) }
        activeAction = null
    }

    private fun sendTypedRequest() {
        val request = input.text.toString().trim()
        if (request.isEmpty()) return
        input.text.clear()
        hideKeyboard()
        onSend(request)
    }

    fun hideKeyboard() {
        context.getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(input.windowToken, 0)
        input.clearFocus()
    }

    private fun appendMessage(sender: String, message: String, fromUser: Boolean): LinearLayout {
        val bubble = ui.column().apply {
            background = ui.surface(if (fromUser) ui.panel else ui.background, ui.border)
            setPadding(ui.dp(14), ui.dp(9), ui.dp(14), ui.dp(9))
            addView(ui.label(sender, 15, ui.accent))
            addView(ui.label(message, 19, ui.primary).apply {
                if (!fromUser) accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            })
        }
        if (messages.childCount >= 16) messages.removeViewAt(0)
        messages.addView(bubble, LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = ui.dp(8)
        })
        scrollToLatest()
        return bubble
    }

    private fun scrollToLatest() {
        scroll.post { scroll.smoothScrollTo(0, content.height) }
    }
}
