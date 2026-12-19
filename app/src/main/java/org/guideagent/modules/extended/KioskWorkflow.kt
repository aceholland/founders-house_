package org.guideagent.modules.extended

internal enum class KioskGoal(val title: String, val labels: List<String>) {
    HOSPITAL("Hospital check-in", listOf("Check in", "Check-in", "Patient registration", "New patient", "Register", "पंजीकरण", "चेक इन")),
    CLIENT("Client registration", listOf("Client registration", "New client", "Registration", "Register", "Sign up", "पंजीकरण")),
    PAYMENT("Payment", listOf("Make payment", "Payment", "Pay", "Pay now", "Pay bill", "भुगतान"))
}

/** Whole entry labels keep a line such as "Cancel payment" from suggesting the wrong action. */
internal fun findKioskEntry(goal: KioskGoal, lines: List<OcrLine>): KioskTarget {
    val keys = goal.labels.map(::entryKey).toSet()
    val candidates = lines.filter { entryKey(it.text) in keys }
    if (candidates.isEmpty()) return KioskTarget.Missing
    if (candidates.size > 1) return KioskTarget.Ambiguous(candidates.take(5))
    return findKioskTarget(candidates.single().text, candidates)
}

private fun entryKey(text: String) = text.trim().lowercase(java.util.Locale.ROOT)
    .replace(Regex("[-‐‑\\s]+"), " ").trimEnd(':')

/** Accept only one consistent, visibly labelled set in the same frame. Never infer a payee. */
internal fun paymentFromKiosk(lines: List<OcrLine>): PaymentReview? {
    fun single(pattern: Regex): String? {
        val matching = lines.mapNotNull { line -> pattern.matchEntire(line.text.trim())?.let { line to it.groupValues[1].trim() } }
        if (matching.isEmpty() || matching.any { (line, _) -> !line.confidence.isFinite() || line.confidence !in 80f..100f }) return null
        return matching.map { it.second }.distinct().singleOrNull()
    }
    val address = single(Regex("""(?:UPI\s*ID|VPA)\s*[:：]\s*(.+)""", RegexOption.IGNORE_CASE)) ?: return null
    val name = single(Regex("""(?:payee(?: name)?|recipient(?: name)?)\s*[:：]\s*(.+)""", RegexOption.IGNORE_CASE)) ?: return null
    val amount = single(Regex("""(?:amount(?: due| payable)?|total(?: due| payable)?)\s*[:：]\s*(.+)""",
        RegexOption.IGNORE_CASE)) ?: return null
    // The currency must be explicit on the amount line and the full numeric text must parse.
    val rupees = Regex("""(?:₹|INR\s+|Rs\.?\s+)\s*([0-9]{1,9}(?:\.[0-9]{1,2})?)""", RegexOption.IGNORE_CASE)
        .matchEntire(amount)?.groupValues?.get(1) ?: return null
    return PaymentReview.parse(address, name, rupees)
}
