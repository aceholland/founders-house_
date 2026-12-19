package org.guideagent.modules.extended

import java.math.BigDecimal

internal data class PaymentReview(val address: String, val name: String, val amount: String) {
    companion object {
        private val amountPattern = Regex("[0-9]{1,9}(\\.[0-9]{1,2})?")
        private val groupedAmount = Regex("(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,2}(?:,[0-9]{2})+,[0-9]{3})(?:\\.[0-9]{1,2})?")

        // Scribe can punctuate a spoken field as a sentence. Keep internal dots and decimals.
        private fun dictatedField(text: String) =
            text.trim().removeSuffix(".").trimEnd().lowercase(java.util.Locale.ROOT)

        fun dictatedAddress(text: String) = dictatedField(text)
            .replace(" at ", "@").replace(" dot ", ".").replace(" underscore ", "_")
            .replace(" ", "")

        fun dictatedAmount(text: String): String? {
            val number = dictatedField(text).removeSuffix("rupees").removeSuffix("rupee").trimEnd()
            if (',' in number && !groupedAmount.matches(number)) return null
            return number.replace(",", "").takeIf { amountPattern.matches(it) }
        }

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
