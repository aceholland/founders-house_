package org.guideagent.modules.extended

/**
 * Basic Hindi forward translation from the NIEPVD Bharati Braille 2.1 Devanagari chart
 * (July 2026), printed pages 1–8. Common literary numbers and punctuation follow the
 * 2025 Bharati conventions. This is an independent limited translator for ordinary text.
 */
internal object HindiBraille {
    private const val NUKTA = 0x093C
    private const val HALANT = 0x094D

    private val vowels = mapOf(
        'अ' to "1", 'आ' to "345", 'इ' to "24", 'ई' to "35", 'उ' to "136", 'ऊ' to "1256",
        'ऋ' to "5-1235", 'ऌ' to "5-123", 'ए' to "15", 'ऐ' to "34", 'ऑ' to "1346",
        'ओ' to "135", 'औ' to "246", 'ॠ' to "6-1235", 'ॡ' to "6-123"
    )
    private val matras = mapOf(
        'ा' to "345", 'ि' to "24", 'ी' to "35", 'ु' to "136", 'ू' to "1256", 'ृ' to "5-1235",
        'ॄ' to "6-1235", 'ॅ' to "1346", 'े' to "15", 'ै' to "34", 'ॉ' to "1346", 'ो' to "135",
        'ौ' to "246", 'ॢ' to "5-123", 'ॣ' to "6-123"
    )
    private val consonants = mapOf(
        'क' to "13", 'ख' to "46", 'ग' to "1245", 'घ' to "126", 'ङ' to "346",
        'च' to "14", 'छ' to "16", 'ज' to "245", 'झ' to "356", 'ञ' to "25",
        'ट' to "23456", 'ठ' to "2456", 'ड' to "1246", 'ढ' to "123456", 'ण' to "3456",
        'त' to "2345", 'थ' to "1456", 'द' to "145", 'ध' to "2346", 'न' to "1345",
        'प' to "1234", 'फ' to "124", 'ब' to "12", 'भ' to "45", 'म' to "134",
        'य' to "13456", 'र' to "1235", 'ल' to "123", 'ळ' to "456", 'व' to "1236",
        'श' to "146", 'ष' to "12346", 'स' to "234", 'ह' to "125"
    )
    private val precomposedWithNukta = mapOf(
        'क़' to 'क', 'ख़' to 'ख', 'ग़' to 'ग', 'ज़' to 'ज', 'ड़' to 'ड', 'ढ़' to 'ढ',
        'फ़' to 'फ', 'य़' to 'य', 'ऩ' to 'न', 'ऱ' to 'र', 'ऴ' to 'ळ'
    )
    private val specials = mapOf(
        'ँ' to "3", 'ं' to "56", 'ः' to "6", 'ऽ' to "2", 'ॐ' to "5-1256",
        '।' to "256", '॥' to "256-256", '॰' to "256", '्' to "4", '़' to "5",
        ',' to "2", ';' to "23", ':' to "25", '.' to "256", '!' to "235", '?' to "236",
        '-' to "36", '–' to "36-36", '—' to "36-36", '…' to "3-3-3", '/' to "34",
        '(' to "2356", ')' to "2356", '\'' to "3", '’' to "3", '“' to "236", '”' to "356",
        '%' to "4-25-1234", '₹' to "4-1235-136"
    )
    private val numbers = listOf("245", "1", "12", "14", "145", "15", "124", "1245", "125", "24")

    private data class Consonant(val next: Int, val pattern: String, val description: String, val halant: Boolean)
    private data class Word(val start: Int, val end: Int)

    fun translate(text: String): BrailleTranslation {
        val points = text.codePoints().toArray()
        val cells = mutableListOf<BrailleCell>()
        var index = 0
        var numeric = false
        var previousConsonant = false
        var openQuote = false

        fun add(pattern: String, label: String) {
            val dots = pattern.split('-')
            dots.forEachIndexed { part, value ->
                val description = if (dots.size == 1) label else "$label, part ${part + 1} of ${dots.size}"
                cells.add(BrailleCell(brailleMask(value), description))
            }
        }

        fun endNumberForLetter() {
            if (numeric) add("56", "Letter indicator after number")
            numeric = false
        }

        while (index < points.size) {
            val point = points[index]
            val char = point.takeIf { it <= Char.MAX_VALUE.code }?.toChar()
            val next = points.getOrNull(index + 1)
            val digit = digitValue(point)
            val consonant = readConsonant(points, index)
            when {
                consonant != null -> {
                    endNumberForLetter()
                    add(consonant.pattern, consonant.description)
                    previousConsonant = !consonant.halant
                    index = consonant.next
                }
                char in vowels -> {
                    endNumberForLetter()
                    // Independent vowels after an intact consonant need a separation cell.
                    if (previousConsonant) add("1", "Independent vowel indicator")
                    add(vowels.getValue(char!!), "Hindi vowel $char")
                    previousConsonant = false
                    index++
                }
                char in matras -> {
                    numeric = false
                    add(matras.getValue(char!!), "Hindi vowel sign $char")
                    previousConsonant = false
                    index++
                }
                digit != null -> {
                    if (!numeric) add("3456", "Numeric indicator")
                    add(numbers[digit], "Digit $digit")
                    numeric = true
                    previousConsonant = false
                    index++
                }
                Character.isWhitespace(point) || Character.isSpaceChar(point) -> {
                    cells.add(BrailleCell(0, if (point == '\n'.code) "Line break" else "Space", BrailleCellKind.SPACE))
                    numeric = false
                    previousConsonant = false
                    index++
                }
                asciiLetter(point) -> {
                    endNumberForLetter()
                    val words = foreignWords(points, index)
                    for ((wordIndex, word) in words.withIndex()) {
                        if (words.size <= 3 || wordIndex == words.lastIndex) add("2", "Foreign word indicator")
                        else if (wordIndex == 0) add("2-2", "Foreign passage indicator")
                        cells.addAll(BrailleReader.translateEnglish(String(points, word.start, word.end - word.start)).cells)
                        val nextWord = words.getOrNull(wordIndex + 1)
                        if (nextWord != null) for (space in word.end until nextWord.start) {
                            cells.add(BrailleCell(0, "Space", BrailleCellKind.SPACE))
                        }
                    }
                    previousConsonant = false
                    index = words.last().end
                }
                char == '.' && next == '.'.code && points.getOrNull(index + 2) == '.'.code -> {
                    add("3-3-3", "Ellipsis")
                    numeric = false
                    previousConsonant = false
                    index += 3
                }
                char == '.' && next?.let(::digitValue) != null && (numeric || index == 0 ||
                    Character.isWhitespace(points[index - 1])) -> {
                    if (!numeric) add("3456", "Numeric indicator")
                    add("46", "Decimal point")
                    numeric = true
                    previousConsonant = false
                    index++
                }
                char == '"' -> {
                    add(if (openQuote) "356" else "236", if (openQuote) "Closing quotation mark" else "Opening quotation mark")
                    openQuote = !openQuote
                    numeric = false
                    previousConsonant = false
                    index++
                }
                char in specials -> {
                    add(specials.getValue(char!!), "Symbol $char")
                    // Commas, hyphens and colons can separate digits within one Bharati number sequence.
                    numeric = numeric && char in listOf(',', '-', ':') && next?.let(::digitValue) != null
                    previousConsonant = false
                    index++
                }
                (point == 0x200C || point == 0x200D) && points.getOrNull(index - 1) == HALANT -> {
                    // The joiner changes the printed shape of a half consonant, whose halant is already present.
                    index++
                }
                else -> {
                    cells.add(unsupportedBrailleCell(point))
                    numeric = false
                    previousConsonant = false
                    index++
                }
            }
        }
        return BrailleTranslation(cells)
    }

    private fun readConsonant(points: IntArray, index: Int): Consonant? {
        val character = points[index].takeIf { it <= Char.MAX_VALUE.code }?.toChar() ?: return null
        val precomposed = precomposedWithNukta[character]
        val base = precomposed ?: character
        var pattern = consonants[base] ?: return null
        var end = index + 1
        val hasNukta = precomposed != null || points.getOrNull(end) == NUKTA
        if (hasNukta) {
            if (precomposed == null) end++
            pattern = when (base) {
                'ड' -> "12456"
                'ढ' -> "5-12456"
                'ळ' -> "5-12356"
                else -> "5-$pattern"
            }
        } else if (points.getOrNull(end) == HALANT) {
            // Ksha and gya are the two compact conjuncts in the current Hindi chart.
            val compact = when {
                base == 'क' && points.getOrNull(end + 1) == 'ष'.code -> "12345"
                base == 'ज' && points.getOrNull(end + 1) == 'ञ'.code -> "156"
                else -> null
            }
            if (compact != null) {
                pattern = compact
                end += 2
            }
        }
        val halant = points.getOrNull(end) == HALANT
        if (halant) {
            pattern = "4-$pattern"
            end++
        }
        val print = String(points, index, end - index)
        return Consonant(end, pattern, "Hindi consonant $print${if (halant) " with halant" else ""}", halant)
    }

    private fun foreignWords(points: IntArray, start: Int): List<Word> {
        val words = mutableListOf<Word>()
        var index = start
        while (index < points.size && asciiLetter(points[index])) {
            val first = index
            while (index < points.size && asciiLetter(points[index])) index++
            words.add(Word(first, index))
            while (index < points.size && points[index] == ' '.code) index++
        }
        return words
    }

    private fun asciiLetter(point: Int): Boolean = point in 'A'.code..'Z'.code || point in 'a'.code..'z'.code

    private fun digitValue(point: Int): Int? = when (point) {
        in '0'.code..'9'.code -> point - '0'.code
        in 0x0966..0x096F -> point - 0x0966
        else -> null
    }
}
