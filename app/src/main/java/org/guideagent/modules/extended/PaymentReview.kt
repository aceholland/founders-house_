package org.guideagent.modules.extended

import java.math.BigDecimal

internal data class PaymentReview(val address: String, val name: String, val amount: String) {
    companion object {
        /** Accept an exact numeric transcription or individually dictated digits for review. */
        fun dictatedAmount(transcript: String): String? {
            val words = transcript.trim().lowercase().removeSuffix(" rupees").removeSuffix(" rupee").trim()
            val number = when {
                Regex("""(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,2}(?:,[0-9]{2})+,[0-9]{3})(?:\.[0-9]{1,2})?""").matches(words) ->
                    words.replace(",", "")
                ' ' in words -> {
                    val digits = StringBuilder()
                    for (word in words.split(Regex("""\s+"""))) {
                        digits.append(if (word == "point") "." else spokenDigit(word) ?: return null)
                    }
                    digits.toString()
                }
                else -> spokenDigit(words) ?: words
            }
            return number.takeIf { amountPattern.matches(it) && it.toBigDecimal() > BigDecimal.ZERO }
        }

        private val amountPattern = Regex("""[0-9]{1,9}(\.[0-9]{1,2})?""")

        fun parse(address: String, name: String, amount: String): PaymentReview? {
            val vpa = address.trim()
            val recipient = name.trim()
            val amountText = amount.trim()
            if (!Regex("[a-zA-Z0-9._-]{1,100}@[a-zA-Z0-9.-]{2,40}").matches(vpa)) return null
            if (recipient.isBlank() || recipient.length > 100 || recipient.any { it.isISOControl() }) return null
            if (!amountPattern.matches(amountText)) return null
            val value = amountText.toBigDecimalOrNull() ?: return null
            if (value <= BigDecimal.ZERO) return null
            return PaymentReview(vpa, recipient, value.setScale(2).toPlainString())
        }
    }
}
