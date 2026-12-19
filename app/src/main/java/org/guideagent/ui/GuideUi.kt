package org.guideagent.ui

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.RippleDrawable
import android.graphics.drawable.StateListDrawable
import android.os.Build
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.text.style.StyleSpan
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.TextView
import org.guideagent.R
import org.guideagent.core.Mode

/** Shared high-contrast native controls and scalable text for both screens. */
internal class GuideUi(private val context: Context) {
    val background = context.getColor(R.color.guide_canvas)
    val panel = context.getColor(R.color.guide_paper)
    val neutral = context.getColor(R.color.guide_neutral)
    val primary = context.getColor(R.color.guide_ink)
    val secondary = context.getColor(R.color.guide_muted)
    val accent = context.getColor(R.color.guide_accent)
    val border = context.getColor(R.color.guide_border)
    val divider = context.getColor(R.color.guide_divider)
    val rose = context.getColor(R.color.guide_rose)
    val roseLight = context.getColor(R.color.guide_rose_light)
    val gold = context.getColor(R.color.guide_gold)
    val blue = context.getColor(R.color.guide_blue)
    val green = context.getColor(R.color.guide_green)
    val warningFill = context.getColor(R.color.guide_warning_fill)
    val warning = context.getColor(R.color.guide_warning)
    val dangerFill = context.getColor(R.color.guide_danger_fill)
    val danger = context.getColor(R.color.guide_danger)

    fun column() = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }

    fun label(message: String, size: Int, color: Int, heading: Boolean = false) = TextView(context).apply {
        text = message
        textSize = size.toFloat()
        setTextColor(color)
        setPadding(0, dp(4), 0, dp(4))
        setLineSpacing(dp(1).toFloat(), if (heading) 1.0f else 1.12f)
        if (heading) {
            typeface = Typeface.create("sans-serif", Typeface.BOLD)
            if (size >= 26) letterSpacing = -0.02f
            if (Build.VERSION.SDK_INT >= 28) isAccessibilityHeading = true
        }
    }

    fun button(title: String, emphasized: Boolean, action: () -> Unit) = Button(context).apply {
        isAllCaps = false
        text = title
        textSize = 18f
        minHeight = dp(56)
        minimumHeight = dp(56)
        gravity = Gravity.CENTER_VERTICAL or Gravity.START
        setPadding(dp(16), dp(10), dp(16), dp(10))
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        backgroundTintList = null
        styleButton(this, emphasized)
        layoutParams = LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(4)
            bottomMargin = dp(4)
        }
        setOnClickListener { action() }
    }

    fun styleButton(button: Button, emphasized: Boolean) {
        val disabled = intArrayOf(-android.R.attr.state_enabled)
        button.setTextColor(ColorStateList(arrayOf(disabled, intArrayOf()),
            intArrayOf(secondary, if (emphasized) panel else primary)))
        button.background = StateListDrawable().apply {
            addState(disabled, surface(neutral, divider, radius = 18))
            addState(intArrayOf(), ripple(if (emphasized) primary else panel,
                if (emphasized) primary else border, radius = 18, dark = emphasized))
        }
    }

    fun styleRoseButton(button: Button) {
        button.setTextColor(primary)
        button.background = ripple(rose, border, radius = 18)
    }

    fun textButton(title: String, action: () -> Unit) = button(title, false, action).apply {
        setTextColor(accent)
        stateListAnimator = null
        elevation = 0f
        background = RippleDrawable(ColorStateList.valueOf(Color.argb(36, 32, 31, 27)),
            null, surface(primary, radius = 12))
    }

    fun styleNavigation(button: Button, selected: Boolean, iconRes: Int) {
        val textColor = if (selected) primary else secondary
        button.setTextColor(textColor)
        button.background = ripple(if (selected) roseLight else panel, radius = 16)
        val config = context.resources.configuration
        if (config.screenWidthDp >= 400 && config.fontScale < 1.3f) setButtonIcon(button, iconRes, textColor, 18)
        else button.setCompoundDrawablesRelative(null, null, null, null)
        button.isSelected = selected
    }

    fun navigationButton(title: String, iconRes: Int, selected: Boolean, action: () -> Unit) =
        button(title, false, action).apply {
            stateListAnimator = null
            elevation = 0f
            minHeight = dp(48)
            minimumHeight = dp(48)
            textSize = 16f
            gravity = Gravity.CENTER
            setPadding(dp(10), dp(9), dp(10), dp(9))
            styleNavigation(this, selected, iconRes)
        }

    fun modeColor(mode: Mode): Int = when (mode) {
        Mode.GUIDE -> gold
        Mode.SOUND -> blue
        Mode.CONTROL -> green
        Mode.IDLE -> neutral
    }

    fun modeIcon(mode: Mode): Int = when (mode) {
        Mode.GUIDE -> R.drawable.ic_guide_tool
        Mode.SOUND -> R.drawable.ic_sound_tool
        Mode.CONTROL -> R.drawable.ic_control_tool
        Mode.IDLE -> R.drawable.ic_assistant_tab
    }

    fun styleModeRow(button: Button, mode: Mode, selected: Boolean) {
        button.isSelected = selected
        if (Build.VERSION.SDK_INT >= 30) button.stateDescription = if (selected) "Active" else null
        button.stateListAnimator = null
        button.elevation = 0f
        button.setTextColor(primary)
        button.background = ripple(if (selected) roseLight else panel, radius = 14)
        button.setPadding(dp(12), dp(9), dp(10), dp(9))
        button.minimumHeight = dp(62)
        button.minHeight = dp(62)
        val symbol = requireNotNull(icon(modeIcon(mode), primary, 22))
        val tile = LayerDrawable(arrayOf(surface(modeColor(mode), radius = 12), symbol)).apply {
            val inset = dp(9)
            setLayerInset(1, inset, inset, inset, inset)
            setBounds(0, 0, dp(40), dp(40))
        }
        button.setCompoundDrawablesRelative(tile, null, icon(R.drawable.ic_chevron, secondary, 16), null)
        button.compoundDrawablePadding = dp(12)
    }

    fun modeTitle(mode: Mode): String = when (mode) {
        Mode.GUIDE -> "Guide"
        Mode.SOUND -> "Sound"
        Mode.CONTROL -> "Control"
        Mode.IDLE -> "Paused"
    }

    fun modeDetail(mode: Mode): String = when (mode) {
        Mode.GUIDE -> "Obstacles and distance"
        Mode.SOUND -> "Environmental alerts"
        Mode.CONTROL -> "Head and face gestures"
        Mode.IDLE -> "All modes paused"
    }

    fun toolButton(mode: Mode, title: String, detail: String, action: () -> Unit) =
        button(title, false, action).apply {
            minHeight = dp(72)
            minimumHeight = dp(72)
            setPadding(dp(16), dp(10), dp(14), dp(10))
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply {
                topMargin = dp(3)
                bottomMargin = dp(3)
            }
            styleTool(this, mode, title, detail, false)
        }

    fun styleTool(button: Button, mode: Mode, title: String, detail: String, active: Boolean) {
        button.isSelected = active
        val displayTitle = if (active) context.getString(R.string.active_mode_label, title) else title
        button.text = twoLineLabel(displayTitle, detail)
        button.contentDescription = "$displayTitle. $detail"
        button.setTextColor(primary)
        button.background = ripple(modeColor(mode), if (active) primary else border,
            radius = 20, strokeWidth = if (active) 2 else 1)
        button.setCompoundDrawablesRelative(icon(modeIcon(mode), primary, 27), null,
            icon(R.drawable.ic_chevron, primary, 19), null)
        button.compoundDrawablePadding = dp(12)
    }

    fun setButtonIcon(button: Button, iconRes: Int, tint: Int, size: Int = 22) {
        button.setCompoundDrawablesRelative(icon(iconRes, tint, size), null, null, null)
        button.compoundDrawablePadding = dp(8)
    }

    private fun icon(resId: Int, tint: Int, size: Int): Drawable? = context.getDrawable(resId)?.mutate()?.apply {
        setTint(tint)
        setBounds(0, 0, dp(size), dp(size))
    }

    private fun twoLineLabel(title: String, detail: String): SpannableString {
        val text = SpannableString("$title\n$detail")
        text.setSpan(StyleSpan(Typeface.BOLD), 0, title.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        text.setSpan(RelativeSizeSpan(0.88f), title.length + 1, text.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        text.setSpan(ForegroundColorSpan(secondary), title.length + 1, text.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        return text
    }

    fun checkBox(title: String, checked: Boolean) = CheckBox(context).apply {
        text = title
        textSize = 18f
        minHeight = dp(56)
        minimumHeight = dp(56)
        isChecked = checked
        setTextColor(primary)
        buttonTintList = ColorStateList.valueOf(accent)
    }

    fun card(fill: Int = panel, stroke: Int = divider, padding: Int = 16) = column().apply {
        background = surface(fill, stroke, radius = 22)
        setPadding(dp(padding), dp(padding), dp(padding), dp(padding))
    }

    fun heroCard() = column().apply {
        background = GradientDrawable(GradientDrawable.Orientation.TL_BR,
            intArrayOf(roseLight, context.getColor(R.color.guide_gold_light))).apply {
            cornerRadius = dp(24).toFloat()
            setStroke(dp(1), divider)
        }
        setPadding(dp(18), dp(16), dp(18), dp(16))
    }

    fun badge(message: String, fill: Int, textColor: Int = primary) = label(message, 14, textColor).apply {
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        background = surface(fill, Color.TRANSPARENT, radius = 18)
        setPadding(dp(11), dp(5), dp(11), dp(5))
    }

    fun addBlock(parent: LinearLayout, view: View, gap: Int = 8) {
        parent.addView(view, LinearLayout.LayoutParams(-1, -2).apply {
            topMargin = dp(gap)
            bottomMargin = dp(gap)
        })
    }

    fun surface(fill: Int, stroke: Int = Color.TRANSPARENT, radius: Int = 20, strokeWidth: Int = 1) = GradientDrawable().apply {
        setColor(fill)
        cornerRadius = dp(radius).toFloat()
        if (stroke != Color.TRANSPARENT) setStroke(dp(strokeWidth), stroke)
    }

    private fun ripple(fill: Int, stroke: Int = Color.TRANSPARENT, radius: Int = 20,
                       strokeWidth: Int = 1, dark: Boolean = false) = RippleDrawable(
        ColorStateList.valueOf(if (dark) Color.argb(45, 255, 255, 255) else Color.argb(36, 32, 31, 27)),
        surface(fill, stroke, radius, strokeWidth), null)

    fun dp(value: Int): Int = (value * context.resources.displayMetrics.density + 0.5f).toInt()
}
