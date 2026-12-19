package org.guideagent.modules.registrationhandoff

import java.util.UUID

internal data class ProviderIdentity(val packageName: String, val uid: Int, val firstInstalledAt: Long)
internal enum class ContactField(val label: String) { NAME("name"), PHONE("phone"), EMAIL("email") }

/** The record and its selection token live only in this app process. Android caches an empty, locked dataset. */
internal class RegistrationGrant {
    private data class Grant(val target: ProviderIdentity, val values: Map<ContactField, String>,
                             val deadline: Long, val token: String)
    data class Offer(val token: String, val fields: Set<ContactField>)
    private var grant: Grant? = null

    @Synchronized fun arm(target: ProviderIdentity, values: Map<ContactField, String>, now: Long,
                          authorizedUntil: Long): Boolean {
        grant = null
        if (now >= authorizedUntil || values[ContactField.NAME].isNullOrBlank()) return false
        val deadline = minOf(authorizedUntil, now + 120_000L)
        grant = Grant(target, values.toMap(), deadline, UUID.randomUUID().toString())
        return true
    }

    private fun active(now: Long): Grant? {
        if (grant?.let { now >= it.deadline } == true) grant = null
        return grant
    }

    @Synchronized fun offer(target: ProviderIdentity, now: Long): Offer? {
        val current = active(now)?.takeIf { it.target == target } ?: return null
        return Offer(current.token, current.values.keys.toSet())
    }

    @Synchronized fun redeem(token: String, target: ProviderIdentity,
                              now: Long): Map<ContactField, String>? {
        val current = active(now)?.takeIf { it.token == token && it.target == target } ?: return null
        grant = null
        return current.values
    }

    @Synchronized fun activePackage(now: Long): String? = active(now)?.target?.packageName
    @Synchronized fun clear() { grant = null }
}

/** Match only whole Android autofill hints. A mixed hint can describe a different recipient or purpose. */
internal fun contactField(hints: List<String>): ContactField? {
    if (hints.isEmpty()) return null
    return hints.map {
        when (it) {
            "name", "personName" -> ContactField.NAME
            "phone", "phoneNumber" -> ContactField.PHONE
            "emailAddress" -> ContactField.EMAIL
            else -> return null
        }
    }.distinct().singleOrNull()
}

internal fun sensitiveFieldIdentifier(value: String): Boolean {
    return identifierWords(value).any { it in sensitiveWords || it in credentialWords }
}

internal fun credentialOrPaymentIdentifier(value: String): Boolean = identifierWords(value).any { it in credentialWords }
private val camelBreak = Regex("([a-z])([A-Z])")
private val acronymBreak = Regex("([A-Z]+)([A-Z][a-z])")
private val separator = Regex("[^a-z0-9]+")
private fun identifierWords(text: String) = camelBreak.replace(acronymBreak.replace(text.take(200), "$1 $2"), "$1 $2").lowercase().split(separator)
private val credentialWords = setOf("login", "signin", "password", "passcode", "username", "credential", "otp",
    "pin", "cvv", "cvc", "card", "credit", "payment", "billing", "bank", "upi", "onetime", "verification")
private val sensitiveWords = setOf("account", "signature", "ssn", "aadhaar", "aadhar", "passport", "insurance",
    "mrn", "diagnosis", "medical", "dob", "birth", "guardian", "emergency", "dependent", "parent", "beneficiary",
    "payer", "payee")
