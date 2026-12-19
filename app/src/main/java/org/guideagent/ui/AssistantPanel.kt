package org.guideagent.ui

import android.content.Context
import android.os.Build
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.TextWatcher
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
import org.guideagent.core.AssistanceNeed
import org.guideagent.core.AdditionalTool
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
    private val onShortcut: (AdditionalTool) -> Unit,
    private val onConversation: () -> Unit,
    onMoreTools: () -> Unit,
    onHelp: () -> Unit,
    onLeaveChat: () -> Unit
) {
    val view = ui.column()
    private val home = ScrollView(context)
    private val homeList = ui.column()
    private val toolsHeading = ui.label("Choose a tool", 28, ui.primary, true)
    private val tools = ui.card(padding = 3)
    private val shortcut = ui.column()
    fun openVoiceSession() {
        showConversation()
        onConversation()
    }
    private val voiceSession = ui.button("Start voice control", true, ::openVoiceSession).apply {
        ui.setButtonIcon(this, R.drawable.ic_mic, ui.panel)
        contentDescription = "Start continuous English voice control while Guide Agent is open. Say stop to finish."
    }
    private var supportsConversation = false
    private val otherModes = ui.textButton("Other modes") {
        choosingAnother = !choosingAnother
        updateToolList()
    }
    private var activeMode = Mode.IDLE
    private var choosingAnother = false
    private val changeTool = ui.button("Change tool", false) {
        choosingAnother = !choosingAnother
        updateToolList()
    }
    private val modeButtons = listOf(Mode.GUIDE, Mode.SOUND, Mode.CONTROL).associateWith { mode ->
        ui.button("", false) {
            choosingAnother = false
            updateToolList()
            onMode(mode)
        }
    }
    private val tactile = TactilePanel(context, ui, onSend, onTouchCue, hasVibrator)
    private val openRequest = ui.button("Ask Guide Agent", true, ::openRequestTapped)

    private fun openRequestTapped() {
        showConversation()
        if (preferredInput == AssistantInput.VOICE_FIRST && voiceAvailable && !supportsConversation) onVoice()
        else input.post {
            if (chat.isShown && input.requestFocus()) {
                context.getSystemService(InputMethodManager::class.java)?.showSoftInput(input, InputMethodManager.SHOW_IMPLICIT)
            }
        }
    }

    private val chat = ui.column()
    private val scroll = ScrollView(context).apply { isFillViewport = true }
    private val thread = ui.column()
    private val messages = ui.column()
    private val firstRequest = ui.textButton("Try “What is active?”") {
        onSend("What is active?", RequestSource.SUGGESTION)
    }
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
    private val sendButton = ui.button("Send", true, ::sendTypedRequest).apply {
        gravity = Gravity.CENTER
        contentDescription = "Send assistant request"
        isEnabled = false
    }
    private val textRow = LinearLayout(context).apply {
        gravity = Gravity.CENTER_VERTICAL
        addView(input, LinearLayout.LayoutParams(0, -2, 1f))
        addView(sendButton, LinearLayout.LayoutParams(-2, -2).apply { marginStart = ui.dp(8) })
    }
    private val voiceButton = ui.button("Speak a request", false, onVoice)
    private val voiceNote = ui.label("", 16, ui.secondary)
    private var preferredInput: AssistantInput? = null
    private var voiceAvailable = false
    private var profile: Profile? = null
    private var activeAction: Button? = null
    private var lastSource: RequestSource? = null

    fun setActiveMode(active: Mode) {
        if (activeMode != active) choosingAnother = false
        activeMode = active
        tactile.setActiveMode(active)
        modeButtons.forEach { (mode, button) -> ui.styleModeRow(button, mode, mode == activeMode) }
        updateToolList()
    }

    private fun updateToolList() {
        val haptic = preferredInput == AssistantInput.HAPTIC_FIRST
        val idle = activeMode == Mode.IDLE
        val preferred = profile?.let(AssistancePersonalization::recommendedModes) ?: modeButtons.keys.toList()
        val filtered = !haptic && idle && preferred.size < modeButtons.size
        otherModes.visibility = if (filtered) View.VISIBLE else View.GONE
        otherModes.text = if (choosingAnother) "Hide other modes" else "Other modes"
        for ((mode, button) in modeButtons) {
            button.visibility = if (!filtered || mode in preferred || choosingAnother) View.VISIBLE else View.GONE
        }
        shortcut.visibility = if (idle && !choosingAnother) View.VISIBLE else View.GONE
        voiceSession.visibility = if (preferredInput == AssistantInput.VOICE_FIRST && supportsConversation &&
            activeMode != Mode.SOUND) View.VISIBLE else View.GONE
        toolsHeading.text = when {
            !filtered -> "Choose a tool"
            preferredInput == AssistantInput.VOICE_FIRST -> "How can I help?"
            profile?.assistanceNeeds?.contains(AssistanceNeed.HEARING) == true -> "Sounds and speech"
            else -> "Your tools"
        }
        tactile.view.visibility = if (haptic) View.VISIBLE else View.GONE
        toolsHeading.visibility = if (!haptic && activeMode == Mode.IDLE) View.VISIBLE else View.GONE
        tools.visibility = if (!haptic && (activeMode == Mode.IDLE || choosingAnother)) View.VISIBLE else View.GONE
        changeTool.visibility = if (!haptic && activeMode != Mode.IDLE) View.VISIBLE else View.GONE
        changeTool.text = if (choosingAnother) "Hide tool list" else "Change tool"
        if (Build.VERSION.SDK_INT >= 30)
            changeTool.stateDescription = if (choosingAnother) "Expanded" else "Collapsed"
    }

    init {
        view.isFocusableInTouchMode = true
        if (Build.VERSION.SDK_INT >= 28) {
            home.accessibilityPaneTitle = "Assistance tools"
            chat.accessibilityPaneTitle = "Ask Guide Agent"
        }
        ui.addBlock(homeList, tactile.view, 4)
        ui.addBlock(homeList, toolsHeading, 8)
        homeList.addView(voiceSession)
        homeList.addView(changeTool)
        homeList.addView(tools)
        homeList.addView(shortcut)
        homeList.addView(otherModes)
        ui.addBlock(homeList, openRequest, 12)
        val links = LinearLayout(context)
        val cfg = context.resources.configuration
        val stackedLinks = cfg.fontScale >= 1.3f || cfg.screenWidthDp < 355
        links.orientation = if (stackedLinks) LinearLayout.VERTICAL else LinearLayout.HORIZONTAL
        listOf(ui.textButton("More assistance tools", onMoreTools), ui.textButton("How to use", onHelp))
            .forEachIndexed { index, link ->
                link.gravity = if (stackedLinks) Gravity.START or Gravity.CENTER_VERTICAL else Gravity.CENTER
                link.textSize = 16f
                link.setPadding(ui.dp(4), ui.dp(8), ui.dp(4), ui.dp(8))
                val size = if (stackedLinks) LinearLayout.LayoutParams(-1, -2)
                    else LinearLayout.LayoutParams(0, -2, if (index == 0) 1.5f else 1f)
                links.addView(link, size)
            }
        homeList.addView(links)
        home.addView(homeList)
        view.addView(home, LinearLayout.LayoutParams(-1, -1))

        val back = ui.textButton("Back to tools", onLeaveChat)
        chat.addView(back)
        thread.addView(ui.label("Ask Guide Agent", 26, ui.primary, true))
        thread.addView(firstRequest)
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
        input.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                sendButton.isEnabled = !s.isNullOrBlank()
            }
            override fun afterTextChanged(s: Editable?) = Unit
        })
    }

    fun updateProfile(updated: Profile) {
        val resetSelection = preferredInput != updated.assistantInput ||
            updated.assistanceNeeds != profile?.assistanceNeeds
        val haptic = updated.assistantInput == AssistantInput.HAPTIC_FIRST
        tactile.updateProfile(updated, haptic && resetSelection)
        if (profile?.assistanceNeeds != updated.assistanceNeeds || profile?.guideAid != updated.guideAid ||
            profile?.language != updated.language) {
            val order = (AssistancePersonalization.recommendedModes(updated) + modeButtons.keys).distinct()
            tools.removeAllViews()
            for (mode in order) {
                val button = modeButtons.getValue(mode)
                button.text = AssistantLanguage.prompt(updated, mode)
                ui.styleModeRow(button, mode, mode == activeMode)
                tools.addView(button, LinearLayout.LayoutParams(-1, -2))
            }
            shortcut.removeAllViews()
            val quickTool = when {
                updated.assistanceNeeds.containsAll(setOf(AssistanceNeed.VISION, AssistanceNeed.HEARING)) -> AdditionalTool.BRAILLE
                AssistanceNeed.HEARING in updated.assistanceNeeds -> AdditionalTool.COMMUNICATE
                AssistanceNeed.VISION in updated.assistanceNeeds -> AdditionalTool.READ
                AssistanceNeed.MOBILITY in updated.assistanceNeeds -> AdditionalTool.ROUTE
                else -> null
            }
            quickTool?.let { tool ->
                shortcut.addView(ui.button(tool.title, false) { onShortcut(tool) })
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
        updateToolList()
        updateRequestButton()
    }

    fun updateVoice(active: Boolean, note: String, available: Boolean = voiceAvailable,
                    continuous: Boolean = supportsConversation, inSession: Boolean = false) {
        voiceAvailable = available
        supportsConversation = continuous
        updateToolList()
        updateRequestButton()
        voiceButton.text = when {
            inSession -> "Stop voice control"
            active -> "Cancel voice request"
            else -> "Speak a request"
        }
        voiceButton.visibility = if (available || active) View.VISIBLE else View.GONE
        ui.setButtonIcon(voiceButton, if (active) R.drawable.ic_stop else R.drawable.ic_mic, ui.primary)
        voiceNote.text = note
        voiceNote.visibility = if (note.isBlank()) View.GONE else View.VISIBLE
    }

    private fun updateRequestButton() {
        val voice = preferredInput == AssistantInput.VOICE_FIRST && voiceAvailable && !supportsConversation
        openRequest.text = when {
            voice -> "Speak a request"
            preferredInput == AssistantInput.VOICE_FIRST && supportsConversation -> "Type a request"
            profile?.assistanceNeeds?.contains(AssistanceNeed.HEARING) == true -> "Type a request"
            else -> "Ask Guide Agent"
        }
        ui.styleButton(openRequest, voiceSession.visibility != View.VISIBLE)
        ui.setButtonIcon(openRequest, if (voice) R.drawable.ic_mic else R.drawable.ic_assistant_tab,
            if (voiceSession.visibility == View.VISIBLE) ui.primary else ui.panel)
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
        firstRequest.visibility = View.VISIBLE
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
        firstRequest.visibility = View.GONE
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
