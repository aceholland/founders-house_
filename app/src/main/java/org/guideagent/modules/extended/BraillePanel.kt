package org.guideagent.modules.extended

import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import org.guideagent.assistant.MessageRole
import org.guideagent.ui.ToolActivity

internal fun buildBraillePanel(host: ToolActivity): LinearLayout = BraillePanel(host).view

private class BraillePanel(private val host: ToolActivity) {
    private val ui = host.ui
    val view = ui.column()
    private val textInput = EditText(host).apply {
        id = View.generateViewId()
        hint = "Type or paste English text"
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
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

    init {
        view.addView(ui.label("Six-dot reader", 24, ui.primary, heading = true))
        view.addView(ui.label("Read plain English one uncontracted Braille cell at a time. The six touch areas follow the usual two-column Braille layout. Tap or activate each dot deliberately. A raised dot gives a short vibration.", 16, ui.secondary))
        if (!host.runtime.hasVibrator()) {
            view.addView(ui.label("This device reports no vibrator. Use the displayed cells or your screen reader.", 16, ui.warning))
        } else if (!host.runtime.profile.vibration) {
            view.addView(ui.label("Vibration is turned off in your Guide Agent profile.", 16, ui.warning))
        }

        val inputCard = ui.card()
        inputCard.addView(ui.label("Text to read", 18, ui.primary, heading = true).apply { labelFor = textInput.id })
        inputCard.addView(textInput)
        inputCard.addView(ui.button("Load typed text", true) { load(textInput.text.toString()) })
        inputCard.addView(ui.button("Use latest assistant reply", false) {
            val message = host.runtime.assistant.recentMessages().lastOrNull { it.role == MessageRole.ASSISTANT }
            if (message == null) host.status("No recent assistant reply is available.") else {
                textInput.setText(message.text)
                load(message.text)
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
        reader.addView(ui.label("Feel cell status gives a short pulse for a symbol, a medium pulse for a space, or a long pulse for an unsupported character. Unsupported characters occupy their own position and never activate a dot.", 16, ui.secondary))
        ui.addBlock(view, reader)
        view.addView(ui.label("Supports letters, numbers, spaces and common punctuation. Accented letters, other writing systems, contractions and specialized notation may need a full translation tool. This touchscreen vibration prototype needs a user who can locate its touch areas and has a working device vibrator.", 16, ui.secondary))
        render()
    }

    private fun load(text: String) {
        translation = BrailleReader.translate(text)
        index = 0
        val count = translation.cells.size
        val unsupported = translation.unsupportedCount
        val description = when {
            count == 0 -> "No text loaded."
            unsupported == 0 -> "$count Braille cells loaded."
            else -> "$count positions loaded, including $unsupported unsupported character${if (unsupported == 1) "" else "s"}."
        }
        translationStatus.text = description
        host.status(description)
        render()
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
