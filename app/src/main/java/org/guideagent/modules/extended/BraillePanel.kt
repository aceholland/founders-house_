package org.guideagent.modules.extended

import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewTreeObserver
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Spinner
import org.guideagent.assistant.MessageRole
import org.guideagent.core.BrailleAlert
import org.guideagent.core.Priority
import org.guideagent.ui.ToolActivity

internal fun buildBraillePanel(host: ToolActivity): LinearLayout = BraillePanel(host).view

private class BraillePanel(private val host: ToolActivity) {
    private val ui = host.ui
    val view = ui.column()
    private val languageChoice = Spinner(host).apply {
        id = View.generateViewId()
        minimumHeight = ui.dp(52)
        adapter = ArrayAdapter(host, android.R.layout.simple_spinner_item,
            listOf("English (UEB)", "हिन्दी (Bharati 2.1)")).apply {
            setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        }
        setSelection(if (host.runtime.profile.language.startsWith("hi", ignoreCase = true)) 1 else 0)
    }
    private val textInput = EditText(host).apply {
        id = View.generateViewId()
        hint = "Type or paste English or Hindi text"
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        isSaveEnabled = false
        imeOptions = android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
        setTextColor(ui.primary)
        setHintTextColor(ui.secondary)
        textSize = 18f
        minLines = 3
        maxLines = 7
        gravity = Gravity.TOP or Gravity.START
        setPadding(ui.dp(12), ui.dp(12), ui.dp(12), ui.dp(12))
        background = ui.surface(ui.panel, ui.border, radius = 12)
    }
    private val translationStatus = ui.label("No text loaded.", 18, ui.secondary).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val alertStatus = ui.label("No sensor alert has been received.", 16, ui.secondary).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val currentAlert = ui.button("Read current sensor alert", true) {
        val alert = host.runtime.braille.currentAlert()
        if (alert == null) host.status("There is no active sensor alert.")
        else loadAlert(alert, "Current sensor alert")
    }
    private val lastAlert = ui.button("Read most recent sensor alert", false) {
        val alert = host.runtime.braille.mostRecentAlert()
        if (alert == null) host.status("No recent sensor alert is available.")
        else loadAlert(alert, "Most recent sensor alert")
    }
    private val position = ui.label("Cell 0 of 0", 22, ui.primary, heading = true).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val cellDetail = ui.label("Load text to begin.", 19, ui.primary).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val dots = (1..6).associateWith { dot ->
        ui.button("$dot  ○", false) { feelDot(dot) }.apply {
            isHapticFeedbackEnabled = false
            minimumHeight = ui.dp(80)
            minHeight = ui.dp(80)
            textSize = 27f
            gravity = Gravity.CENTER
        }
    }
    private val previous = ui.button("Previous cell", false) { move(-1) }
    private val next = ui.button("Next cell", true) { move(1) }
    private val statusButton = ui.button("Feel cell status", false) { feelStatus() }.apply {
        isHapticFeedbackEnabled = false
    }
    private var translation = BrailleTranslation(emptyList())
    private var index = 0
    private var textLoaded = false
    private val alertListener: (BrailleAlert?) -> Unit = { alert ->
        updateAlertAvailability()
        // Preserve the reader position once the user has chosen a text or alert.
        if (!textLoaded && host.runtime.profile.brailleAlerts) {
            if (alert != null) loadAlert(alert, "Current sensor alert")
            else host.runtime.braille.mostRecentAlert()?.let { loadAlert(it, "Most recent sensor alert") }
        }
    }
    private val focusListener = ViewTreeObserver.OnWindowFocusChangeListener { focused ->
        if (focused) registerAlertListener() else unregisterAlertListener()
    }

    init {
        view.addView(ui.label("Tap each dot. A raised dot gives a short vibration.", 16, ui.secondary))
        if (!host.runtime.hasVibrator()) {
            view.addView(ui.label("This device reports no vibrator. Use the displayed cells or your screen reader.", 16, ui.warning))
        } else if (!host.runtime.profile.vibration) {
            view.addView(ui.label("Vibration is turned off in your Guide Agent profile.", 16, ui.warning))
        }

        val alertCard = ui.card()
        alertCard.addView(ui.label("Sensor alerts", 18, ui.primary, heading = true))
        alertCard.addView(alertStatus)
        alertCard.addView(currentAlert)
        alertCard.addView(lastAlert)
        alertCard.addView(ui.label("After a sensor mode pauses, its most recent alert remains available during this app session.", 16, ui.secondary))
        if (host.runtime.braille.mostRecentAlert() != null || host.runtime.braille.currentAlert() != null)
            ui.addBlock(view, alertCard)

        val inputCard = ui.card()
        inputCard.addView(ui.label("Braille code", 18, ui.primary, heading = true).apply { labelFor = languageChoice.id })
        inputCard.addView(languageChoice)
        inputCard.addView(ui.label("Text to read", 18, ui.primary, heading = true).apply { labelFor = textInput.id })
        inputCard.addView(textInput)
        inputCard.addView(ui.button("Load typed text", true) {
            load(textInput.text.toString(), selectedLanguage(), "Typed text")
        })
        inputCard.addView(ui.button("Use latest assistant reply", false) {
            val message = host.runtime.assistant.recentMessages().lastOrNull { it.role == MessageRole.ASSISTANT }
            if (message == null) host.status("No recent assistant reply is available.") else {
                val language = if (BrailleReader.hasDevanagari(message.text)) "hi-IN" else "en-IN"
                selectLanguage(language)
                textInput.setText(message.text)
                load(message.text, language, "Latest assistant reply")
            }
        })
        inputCard.addView(translationStatus)
        ui.addBlock(view, inputCard)

        val reader = ui.card(ui.roseLight)
        reader.addView(position)
        reader.addView(cellDetail)
        reader.addView(ui.label("Dots 1, 2 and 3 are on the left. Dots 4, 5 and 6 are on the right.", 16, ui.secondary))
        for (left in 1..3) {
            reader.addView(LinearLayout(host).apply {
                orientation = LinearLayout.HORIZONTAL
                addWeighted(dots.getValue(left))
                addWeighted(dots.getValue(left + 3))
            })
        }
        reader.addView(LinearLayout(host).apply {
            orientation = LinearLayout.HORIZONTAL
            addWeighted(previous)
            addWeighted(next)
        })
        reader.addView(statusButton)
        host.addOptions(reader, "pulse guide", ui.label("Feel cell status gives a short pulse for a symbol, a medium pulse for a space, or a long pulse for an unsupported character. Unsupported characters occupy their own position and never activate a dot.", 16, ui.secondary))
        ui.addBlock(view, reader)
        if (alertCard.parent == null) host.addOptions(view, "sensor alerts", alertCard)
        host.addOptions(view, "supported Braille", ui.label("Supports basic English UEB and Hindi Bharati 2.1 letters, common conjuncts, numbers and punctuation. Other scripts, contractions and specialized notation may need a full translation tool. This touchscreen vibration reader needs a user who can locate its six touch areas and has a working device vibrator.", 16, ui.secondary))
        updateAlertAvailability()
        view.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) {
                v.viewTreeObserver.addOnWindowFocusChangeListener(focusListener)
                registerAlertListener()
            }

            override fun onViewDetachedFromWindow(v: View) {
                if (v.viewTreeObserver.isAlive) v.viewTreeObserver.removeOnWindowFocusChangeListener(focusListener)
                unregisterAlertListener()
            }
        })
        host.addCleanup(::unregisterAlertListener)
        render()
    }

    private fun registerAlertListener() {
        if (host.runtime.braille.listener !== alertListener) host.runtime.braille.listener = alertListener
        else updateAlertAvailability()
    }

    private fun unregisterAlertListener() {
        if (host.runtime.braille.listener === alertListener) host.runtime.braille.listener = null
    }

    private fun updateAlertAvailability() {
        val current = host.runtime.braille.currentAlert()
        val last = host.runtime.braille.mostRecentAlert()
        currentAlert.isEnabled = current != null
        lastAlert.isEnabled = last != null
        alertStatus.text = when {
            current != null -> "Current ${current.event.priority.name.lowercase()} alert available."
            last != null -> "Most recent ${last.event.priority.name.lowercase()} alert available."
            else -> "No sensor alert has been received."
        }
    }

    private fun selectedLanguage(): String = if (languageChoice.selectedItemPosition == 1) "hi-IN" else "en-IN"

    private fun selectLanguage(language: String) {
        languageChoice.setSelection(if (language.startsWith("hi", ignoreCase = true)) 1 else 0)
    }

    private fun loadAlert(alert: BrailleAlert, source: String) {
        selectLanguage(alert.language)
        textInput.setText(alert.message)
        showTranslation(alert.translation, source)
    }

    private fun load(text: String, language: String, source: String) =
        showTranslation(BrailleReader.translate(text, language), source)

    private fun showTranslation(translated: BrailleTranslation, source: String) {
        translation = translated
        textLoaded = true
        index = 0
        val count = translation.cells.size
        val unsupported = translation.unsupportedCount
        val description = when {
            count == 0 -> "No text loaded."
            unsupported == 0 -> "$count Braille cells loaded."
            else -> "$count positions loaded, including $unsupported unsupported character${if (unsupported == 1) "" else "s"}."
        }
        translationStatus.text = "$source. $description"
        host.status(description)
        render()
        if (count > 0) host.bringIntoView(position)
    }

    private fun move(amount: Int) {
        val target = index + amount
        if (target in translation.cells.indices) {
            index = target
            render()
        }
    }

    private fun feelDot(dot: Int) {
        val cell = translation.cells.getOrNull(index) ?: return
        if (cell.kind == BrailleCellKind.SYMBOL && cell.raised(dot)) pulse(65L)
    }

    private fun feelStatus() {
        val cell = translation.cells.getOrNull(index) ?: return
        pulse(when (cell.kind) {
            BrailleCellKind.SYMBOL -> 65L
            BrailleCellKind.SPACE -> 190L
            BrailleCellKind.UNSUPPORTED -> 410L
        })
    }

    private fun pulse(milliseconds: Long) {
        when {
            host.runtime.feedback.current?.priority in setOf(Priority.WARNING, Priority.DANGER) ->
                host.status("An active sensor alert has priority. Try tactile reading after it clears.")
            !host.runtime.hasVibrator() -> host.status("This device reports no vibrator.")
            !host.runtime.profile.vibration -> host.status("Vibration is turned off in your Guide Agent profile.")
            else -> host.pulse(milliseconds)
        }
    }

    private fun render() {
        val cell = translation.cells.getOrNull(index)
        position.text = "Cell ${if (cell == null) 0 else index + 1} of ${translation.cells.size}"
        cellDetail.text = when {
            cell == null -> "Load text to begin."
            cell.kind == BrailleCellKind.UNSUPPORTED -> cell.description
            cell.kind == BrailleCellKind.SPACE -> cell.description
            else -> "${cell.glyph}  ${cell.description}"
        }
        dots.forEach { (dot, button) ->
            val raised = cell?.raised(dot) == true
            button.text = "$dot  ${if (raised) "●" else "○"}"
            button.contentDescription = "Dot $dot, ${if (raised) "raised" else "empty"}"
            button.isEnabled = cell != null
            ui.styleButton(button, raised)
        }
        previous.isEnabled = cell != null && index > 0
        next.isEnabled = cell != null && index + 1 < translation.cells.size
        statusButton.isEnabled = cell != null
    }

    private fun LinearLayout.addWeighted(button: Button) {
        addView(button, LinearLayout.LayoutParams(0, -2, 1f).apply {
            setMargins(ui.dp(3), ui.dp(3), ui.dp(3), ui.dp(3))
        })
    }
}
