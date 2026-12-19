package org.guideagent.ui

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.TextView

/** Shared high-contrast native controls and scalable text for both screens. */
internal class GuideUi(private val context: Context) {
    val background = Color.rgb(17, 24, 32)
    val panel = Color.rgb(30, 45, 54)
    val primary = Color.rgb(241, 249, 251)
    val secondary = Color.rgb(184, 207, 212)
    val accent = Color.rgb(154, 239, 217)
    val border = Color.rgb(77, 105, 114)
    val danger = Color.rgb(255, 163, 163)

    fun column() = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }

    fun label(message: String, size: Int, color: Int, heading: Boolean = false) = TextView(context).apply {
        text = message
        textSize = size.toFloat()
        setTextColor(color)
        setPadding(0, dp(5), 0, dp(5))
        if (heading) {
            setTypeface(typeface, Typeface.BOLD)
            if (Build.VERSION.SDK_INT >= 28) isAccessibilityHeading = true
        }
    }

    fun button(title: String, emphasized: Boolean, action: () -> Unit) = Button(context).apply {
        isAllCaps = false
        text = title
        textSize = 18f
        minHeight = dp(56)
        gravity = Gravity.CENTER_VERTICAL or Gravity.START
        setPadding(dp(16), dp(10), dp(16), dp(10))
        styleButton(this, emphasized)
        layoutParams = LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(4)
            bottomMargin = dp(4)
        }
        setOnClickListener { action() }
    }

    fun styleButton(button: Button, emphasized: Boolean) {
        button.setTextColor(if (emphasized) Color.rgb(12, 35, 33) else primary)
        button.background = RippleDrawable(ColorStateList.valueOf(Color.rgb(111, 147, 148)),
            surface(if (emphasized) accent else panel, border), null)
    }

    fun checkBox(title: String, checked: Boolean) = CheckBox(context).apply {
        text = title
        textSize = 18f
        minHeight = dp(56)
        isChecked = checked
        setTextColor(primary)
        buttonTintList = ColorStateList.valueOf(accent)
    }

    fun surface(fill: Int, stroke: Int) = GradientDrawable().apply {
        setColor(fill)
        cornerRadius = dp(12).toFloat()
        setStroke(dp(1), stroke)
    }

    fun dp(value: Int): Int = (value * context.resources.displayMetrics.density + 0.5f).toInt()
}
