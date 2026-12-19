package org.guideagent.modules.extended

private val digits = mapOf("zero" to "0", "oh" to "0", "one" to "1", "two" to "2", "three" to "3",
    "four" to "4", "five" to "5", "six" to "6", "seven" to "7", "eight" to "8", "nine" to "9")

internal fun spokenDigit(word: String): String? = digits[word]
