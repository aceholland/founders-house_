package org.guideagent.modules.extended

internal enum class RegistrationField(val required: Boolean, val limit: Int) {
    ORGANIZATION(true, 120), NAME(true, 120), SERVICE(false, 120), PHONE(false, 32), EMAIL(false, 254);

    fun label(hospital: Boolean): String = when (this) {
        ORGANIZATION -> if (hospital) "Hospital or clinic" else "Client or organization"
        NAME -> if (hospital) "Patient name" else "Full name"
        SERVICE -> if (hospital) "Department" else "Service requested"
        PHONE -> "Callback number"
        EMAIL -> "Email address"
    }

    fun problem(input: String): String? {
        val value = input.trim()
        if (input.any { it.isISOControl() || it == '\u2028' || it == '\u2029' }) return "Enter a single line of text."
        if (value.isEmpty()) return if (required) "Enter an answer to continue." else null
        if (value.length > limit) return "Use $limit characters or fewer."
        if (this == PHONE && (!value.matches(Regex("\\+?[0-9 ()-]+")) || value.count(Char::isDigit) !in 7..15)) {
            return "Use a callback number with 7 to 15 digits, or skip it."
        }
        if (this == EMAIL && !value.matches(Regex("[^@\\s]+@[^@\\s.]+(?:\\.[^@\\s.]+)+"))) {
            return "Enter an address such as name@example.org, or skip it."
        }
        return null
    }
}

internal data class RegistrationReview(val fullName: String, val phone: String?, val email: String?, val text: String)

/** Activity-local draft. Only an explicitly reviewed copy can leave this object. */
internal class RegistrationDraft(val hospital: Boolean) {
    enum class Page { ENTRY, REVIEW, PICK_FILE, WRITE_FILE, CANCELLED }
    var page = Page.ENTRY
        private set
    var field = RegistrationField.ORGANIZATION
        private set
    var revision = 0L
        private set
    var copySaved = false
        private set
    var interviewing = false
        private set
    private var editingReview = false
    private val answers = mutableMapOf<RegistrationField, String>()
    val title get() = if (hospital) "Hospital registration" else "Client registration"
    fun answer(key: RegistrationField) = answers[key].orEmpty()

    fun startInterview(): Boolean {
        if (page != Page.ENTRY || interviewing) return false
        interviewing = true
        revision++
        return true
    }

    fun pauseInterview() {
        if (interviewing) {
            interviewing = false
            revision++
        }
    }

    fun awaitingVoice(token: Long) = interviewing && page == Page.ENTRY && revision == token

    /** A turn can only answer its original question. Spoken commands never initiate a handoff or a file write. */
    fun acceptSpokenAnswer(token: Long, text: String): String? {
        if (!awaitingVoice(token)) return null
        val command = text.trim().trimEnd('.', '!', '?', '।').lowercase(java.util.Locale.ROOT)
        val skip = command in setOf("skip", "skip this question", "छोड़ें", "स्किप")
        val problem = when {
            command in setOf("stop", "pause", "stop interview", "pause interview", "cancel", "cancel interview", "रुकें", "रुको") ->
                "Voice interview paused. Your answers are still in this draft."
            command.isBlank() -> "No answer was heard. The interview is paused."
            skip && field.required -> "This question needs an answer. Type it or restart the interview."
            skip -> advance("")
            else -> advance(spokenValue(field, text))
        }
        if (problem != null || page == Page.REVIEW) pauseInterview()
        return problem
    }

    fun advance(input: String): String? {
        if (page != Page.ENTRY) return "Open the question before changing an answer."
        field.problem(input)?.let { return it }
        if (answer(field) != input.trim()) copySaved = false
        answers[field] = input.trim()
        revision++
        val next = RegistrationField.entries.getOrNull(field.ordinal + 1)
        if (editingReview || next == null) {
            page = Page.REVIEW
            editingReview = false
        } else field = next
        return null
    }

    fun edit(key: RegistrationField) {
        if (page != Page.REVIEW) return
        field = key
        editingReview = true
        page = Page.ENTRY
        revision++
    }

    fun back() {
        if (page != Page.ENTRY) return
        if (editingReview) {
            editingReview = false
            page = Page.REVIEW
        } else field = RegistrationField.entries.getOrNull(field.ordinal - 1) ?: return
        revision++
    }

    val canGoBack get() = editingReview || field.ordinal > 0
    val willReviewNext get() = editingReview || field == RegistrationField.entries.last()

    fun review(): RegistrationReview? {
        if (page != Page.REVIEW) return null
        val text = buildString {
            appendLine("$title draft")
            for (key in RegistrationField.entries) {
                appendLine("${key.label(hospital)}: ${answer(key).ifEmpty { "Not provided" }}")
            }
            append("Prepared for review by the receiving organization. Await their registration confirmation.")
        }
        return RegistrationReview(answer(RegistrationField.NAME), answer(RegistrationField.PHONE).ifEmpty { null },
            answer(RegistrationField.EMAIL).ifEmpty { null }, text)
    }

    fun beginCopy(): Long? {
        if (page != Page.REVIEW || copySaved) return null
        page = Page.PICK_FILE
        return ++revision
    }

    fun startWrite(token: Long): Boolean {
        if (page != Page.PICK_FILE || token != revision) return false
        page = Page.WRITE_FILE
        return true
    }

    fun finishCopy(token: Long, saved: Boolean) {
        if (token != revision || (page != Page.PICK_FILE && page != Page.WRITE_FILE)) return
        copySaved = page == Page.WRITE_FILE && saved
        page = Page.REVIEW
        revision++
    }

    fun cancel() {
        answers.clear()
        copySaved = false
        interviewing = false
        editingReview = false
        page = Page.CANCELLED
        revision++
    }
}

internal fun spokenValue(field: RegistrationField, raw: String): String {
    val answer = raw.trim()
    if (field != RegistrationField.PHONE && field != RegistrationField.EMAIL) return answer
    // Scribe can append a sentence terminator to a dictated number or address.
    val text = answer.trimEnd('.', '!', '?', '।').trimEnd().ifEmpty { answer }
    if (field == RegistrationField.EMAIL) {
        return text.replace(Regex("\\s+at\\s+", RegexOption.IGNORE_CASE), "@")
            .replace(Regex("\\s+dot\\s+", RegexOption.IGNORE_CASE), ".")
            .replace(Regex("\\s*([@.])\\s*"), "$1")
    }
    val digits = mapOf("zero" to "0", "oh" to "0", "one" to "1", "two" to "2", "three" to "3",
        "four" to "4", "five" to "5", "six" to "6", "seven" to "7", "eight" to "8", "nine" to "9", "plus" to "+")
    val words = text.lowercase(java.util.Locale.ROOT).split(Regex("\\s+"))
    return words.joinToString("") { word -> digits[word] ?: word }
}
