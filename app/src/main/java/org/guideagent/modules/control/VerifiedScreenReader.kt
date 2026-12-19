package org.guideagent.modules.control

import android.os.Build
import android.view.accessibility.AccessibilityNodeInfo
import java.util.Locale

/** A single fresh screen read for the exact system app chosen by the verified request. */
internal class ScreenReadGrant(private val clock: () -> Long) {
    private var target: String? = null
    private var deadline = 0L

    fun issue(packageName: String) {
        require(packageName.isNotBlank())
        target = packageName
        deadline = clock() + 12_000L
    }

    fun pending(): String? {
        if (clock() >= deadline) clear()
        return target
    }

    fun consume(packageName: String): Boolean {
        if (pending() != packageName) return false
        clear()
        return true
    }

    fun clear() { target = null; deadline = 0L }
}

internal fun safeSpokenScreenLabel(value: String, editable: Boolean, sensitive: Boolean): String? {
    if (editable || sensitive) return null
    val text = value.trim().replace(Regex("""\s+"""), " ")
    if (text.isBlank() || text.length > 100 || text.any { it.isISOControl() }) return null
    val folded = text.lowercase(Locale.ROOT)
    val protected = listOf("password", "passcode", "one-time code", "verification code", "otp",
        "security code", "unlock", "payment pin", "upi pin", "card number", "cvv", "pin code")
    if (protected.any { it in folded }) return null
    // Discard digit-heavy content, which may be a contact, verification code or account identifier.
    if (text.count(Char::isDigit) >= 4) return null
    return text
}

/** A bounded visit of accessible labels. No screenshot, editable values, or file is created. */
internal fun readVisibleSystemLabels(root: AccessibilityNodeInfo): List<String> {
    val labels = linkedSetOf<String>()
    var visited = 0
    fun visit(node: AccessibilityNodeInfo, depth: Int) {
        if (++visited > 160 || depth > 12 || labels.size >= 16 || !node.isVisibleToUser) return
        val sensitive = node.isPassword || (Build.VERSION.SDK_INT >= 34 && node.isAccessibilityDataSensitive)
        if (sensitive || node.isEditable) return
        val label = node.text?.toString()?.takeIf { it.isNotBlank() }
            ?: node.contentDescription?.toString().orEmpty()
        safeSpokenScreenLabel(label, node.isEditable, sensitive)?.let { labels += it }
        for (index in 0 until node.childCount.coerceAtMost(32)) {
            if (visited >= 160 || labels.size >= 16) break
            val child = node.getChild(index) ?: continue
            try { visit(child, depth + 1) } finally { recycleScreenNode(child) }
        }
    }
    visit(root, 0)
    return labels.toList()
}

@Suppress("DEPRECATION")
internal fun recycleScreenNode(node: AccessibilityNodeInfo) {
    if (Build.VERSION.SDK_INT < 33) node.recycle()
}
