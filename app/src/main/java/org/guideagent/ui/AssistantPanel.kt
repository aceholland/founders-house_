package org.guideagent.ui

import android.content.Context
import android.os.Build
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
import org.guideagent.core.AssistantInput
import org.guideagent.core.Haptic
import org.guideagent.core.Mode
import org.guideagent.core.Profile

/** Everyday actions stay on Home. Requests and their history have their own screen. */
internal class AssistantPanel(
    private val context: Context,
    private val ui: GuideUi,
    private val onSend: (String, RequestSource) -> Unit,
    private val onVoice: () -> Unit,
    private val pinComposer: Boolean,
    onTouchCue: (Haptic) -> Boolean,
    hasVibrator: Boolean,
    onMode: (Mode) -> Unit,
    onMoreTools: () -> Unit,
    onHelp: () -> Unit,
    onLeaveChat: () -> Unit
) {
    val view = ui.column()
    private val home = ScrollView(context)
    private val homeList = ui.column()
    private val toolsHeading = ui.label("Choose a tool", 29, ui.primary, true)
    private val tools = ui.column()
    private val modeButtons = listOf(Mode.GUIDE, Mode.SOUND, Mode.CONTROL).associateWith { mode ->
        ui.button("", false) { onMode(mode) }
    }
    private val tactile = TactilePanel(context, ui, onSend, onTouchCue, hasVibrator)
    private val openRequest = ui.button("Ask Guide Agent", true) {
        showConversation()
        if (preferredInput == AssistantInput.VOICE_FIRST && voiceAvailable) onVoice()
    }

    private val chat = ui.column()
    private val scroll = ScrollView(context).apply { isFillViewport = true }
    private val thread = ui.column()
    private val messages = ui.column()
    private val busy = ui.label("", 16, ui.secondary).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        visibility = View.GONE
    }
    private val composer = ui.column()
    private val input = EditText(context).apply {
        textSize = 18f
        hint = "Type a request"
        setTextColor(ui.primary)
        setHintTextColor(ui.secondary)
        minimumHeight = ui.dp(54)
        maxLines = 3
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        imeOptions = EditorInfo.IME_ACTION_SEND
        filters = arrayOf(InputFilter.LengthFilter(240))
        setPadding(ui.dp(14), ui.dp(10), ui.dp(14), ui.dp(10))
        background = ui.surface(ui.panel, ui.border, radius = 16)
    }
    private val textRow = LinearLayout(context).apply {
        gravity = Gravity.CENTER_VERTICAL
        addView(input, LinearLayout.LayoutParams(0, -2, 1f))
        addView(ui.button("Send", true, ::sendTypedRequest).apply {
            gravity = Gravity.CENTER
            contentDescription = "Send assistant request"
        }, LinearLayout.LayoutParams(-2, -2).apply { marginStart = ui.dp(8) })
    }
    private val voiceButton = ui.button("Speak a request", false, onVoice)
    private val voiceNote = ui.label("", 16, ui.secondary)
    private var preferredInput: AssistantInput? = null
    private var voiceAvailable = false
    private var profile: Profile? = null
    private var activeAction: Button? = null
    private var lastSource: RequestSource? = null

    fun setActiveMode(active: Mode) {
        modeButtons.forEach { (mode, button) ->
            val selected = mode == active
            button.isSelected = selected
            if (Build.VERSION.SDK_INT >= 30) button.stateDescription = if (selected) "Active" else null
            if (selected) ui.styleRoseButton(button) else ui.styleButton(button, false)
        }
    }

    init {
        view.isFocusableInTouchMode = true
        if (Build.VERSION.SDK_INT >= 28) {
            home.accessibilityPaneTitle = "Assistance tools"
            chat.accessibilityPaneTitle = "Ask Guide Agent"
        }
        ui.addBlock(homeList, tactile.view, 4)
        ui.addBlock(homeList, toolsHeading, 4)
        homeList.addView(tools)
        ui.addBlock(homeList, openRequest, 8)
        homeList.addView(ui.textButton("More assistance tools", onMoreTools))
        homeList.addView(ui.textButton("How to use", onHelp))
        home.addView(homeList)
        view.addView(home, LinearLayout.LayoutParams(-1, -1))

        val back = ui.button("Back to tools", false, onLeaveChat)
        chat.addView(back)
        thread.addView(ui.label("Ask Guide Agent", 26, ui.primary, true))
        thread.addView(messages)
        thread.addView(busy)
        scroll.addView(thread)
        chat.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
        if (pinComposer) chat.addView(composer) else thread.addView(composer)
        view.addView(chat, LinearLayout.LayoutParams(-1, -1))
        chat.visibility = View.GONE
        input.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_SEND) { sendTypedRequest(); true } else false
        }
    }

    fun updateProfile(updated: Profile) {
        val resetSelection = preferredInput != updated.assistantInput ||
            updated.assistanceNeeds != profile?.assistanceNeeds
        val haptic = updated.assistantInput == AssistantInput.HAPTIC_FIRST
        tactile.view.visibility = if (haptic) View.VISIBLE else View.GONE
        toolsHeading.visibility = if (haptic) View.GONE else View.VISIBLE
        tools.visibility = toolsHeading.visibility
        tactile.updateProfile(updated, haptic && resetSelection)
        if (profile?.assistanceNeeds != updated.assistanceNeeds || profile?.guideAid != updated.guideAid ||
            profile?.language != updated.language) {
            val order = (AssistancePersonalization.recommendedModes(updated) + modeButtons.keys).distinct()
            tools.removeAllViews()
            for (mode in order) {
                val button = modeButtons.getValue(mode)
                button.text = AssistantLanguage.prompt(updated, mode)
                ui.setButtonIcon(button, ui.modeIcon(mode), ui.primary)
                tools.addView(button)
            }
        }
        if (preferredInput != updated.assistantInput) {
            preferredInput = updated.assistantInput
            composer.removeAllViews()
            if (preferredInput == AssistantInput.VOICE_FIRST) composer.addView(voiceButton)
            composer.addView(textRow)
            if (preferredInput != AssistantInput.VOICE_FIRST) composer.addView(voiceButton)
            composer.addView(voiceNote)
            updateRequestButton()
        }
        profile = updated
    }

    fun updateVoice(active: Boolean, note: String, available: Boolean = voiceAvailable) {
        voiceAvailable = available
        updateRequestButton()
        voiceButton.text = if (active) "Cancel voice request" else "Speak a request"
        voiceButton.visibility = if (available || active) View.VISIBLE else View.GONE
        ui.setButtonIcon(voiceButton, if (active) R.drawable.ic_stop else R.drawable.ic_mic, ui.primary)
        voiceNote.text = note
        voiceNote.visibility = if (note.isBlank()) View.GONE else View.VISIBLE
    }

    private fun updateRequestButton() {
        val voice = preferredInput == AssistantInput.VOICE_FIRST && voiceAvailable
        openRequest.text = if (voice) "Speak a request" else "Ask Guide Agent"
        ui.setButtonIcon(openRequest, if (voice) R.drawable.ic_mic else R.drawable.ic_assistant_tab, ui.panel)
        val aboveTools = homeList.indexOfChild(openRequest) < homeList.indexOfChild(tools)
        if (voice != aboveTools) {
            homeList.removeView(openRequest)
            val index = homeList.indexOfChild(tools) + if (voice) 0 else 1
            homeList.addView(openRequest, index)
        }
    }

    private fun showConversation() {
        if (chat.visibility == View.VISIBLE) return
        home.visibility = View.GONE
        chat.visibility = View.VISIBLE
        scroll.post { scroll.scrollTo(0, thread.height) }
    }

    fun leaveConversation(): Boolean {
        if (chat.visibility != View.VISIBLE) return false
        hideKeyboard()
        chat.visibility = View.GONE
        home.visibility = View.VISIBLE
        openRequest.requestFocus()
        return true
    }

    fun setBusy(interpreting: Boolean) {
        busy.text = if (interpreting) "Understanding your request on-device…" else ""
        busy.visibility = if (interpreting) View.VISIBLE else View.GONE
    }

    fun addUserMessage(text: String, source: RequestSource) {
        lastSource = source
        if (source != RequestSource.TACTILE) showConversation()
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
        if (lastSource != RequestSource.TACTILE || action != null) showConversation()
        if (chat.visibility == View.VISIBLE) scroll.post {
            val target = if (pinComposer) thread.height else messages.top + bubble.top
            scroll.smoothScrollTo(0, target)
        }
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
        if (preferredInput == AssistantInput.HAPTIC_FIRST) home.post { home.scrollTo(0, 0) }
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
            background = ui.surface(if (fromUser) ui.roseLight else ui.panel, ui.divider, radius = 18)
            setPadding(ui.dp(14), ui.dp(9), ui.dp(14), ui.dp(9))
            addView(ui.label(sender, 15, ui.secondary))
            addView(ui.label(message, 19, ui.primary).apply {
                if (!fromUser && live) accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            })
        }
        if (messages.childCount >= RECENT_MESSAGE_LIMIT) messages.removeViewAt(0)
        messages.addView(bubble, LinearLayout.LayoutParams(-1, -2).apply {
            topMargin = ui.dp(8)
            if (fromUser) marginStart = ui.dp(16) else marginEnd = ui.dp(16)
        })
        return bubble
    }
}
