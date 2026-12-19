package org.guideagent.core

/** Optional, deliberately entered contact. The number is suitable for a tel: or smsto: URI. */
internal data class TrustedContact(val name: String, val phone: String) {
    companion object {
        fun parse(name: String, phone: String): TrustedContact? {
            val cleanName = name.trim()
            val cleanPhone = phone.trim().replace(Regex("[ ()-]"), "")
            if (cleanName.isBlank() || cleanName.length > 80 || cleanName.any { it.isISOControl() }) return null
            if (!Regex("\\+?[0-9]{7,15}").matches(cleanPhone)) return null
            return TrustedContact(cleanName, cleanPhone)
        }
    }
}
