package org.guideagent.modules.extended

import java.math.BigDecimal

internal data class PaymentReview(val address: String, val name: String, val amount: String) {
    companion object {
        fun parse(address: String, name: String, amount: String): PaymentReview? {
            val vpa = address.trim()
            val recipient = name.trim()
            val amountText = amount.trim()
            if (!Regex("[a-zA-Z0-9._-]{1,100}@[a-zA-Z0-9.-]{2,40}").matches(vpa)) return null
            if (recipient.isBlank() || recipient.length > 100 || recipient.any { it.isISOControl() }) return null
            if (!Regex("[0-9]{1,9}(\\.[0-9]{1,2})?").matches(amountText)) return null
            val value = amountText.toBigDecimalOrNull() ?: return null
            if (value <= BigDecimal.ZERO) return null
            return PaymentReview(vpa, recipient, value.setScale(2).toPlainString())
        }
    }
}
