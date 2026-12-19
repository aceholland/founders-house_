package org.guideagent.modules.extended

internal enum class BrailleCellKind { SYMBOL, SPACE, UNSUPPORTED }

internal data class BrailleCell(
    val mask: Int,
    val description: String,
    val kind: BrailleCellKind = BrailleCellKind.SYMBOL
) {
    init { require(mask in 0..63) }

    fun raised(dot: Int): Boolean = dot in 1..6 && (mask and (1 shl (dot - 1))) != 0
    val glyph: Char get() = (0x2800 + mask).toChar()
}

internal data class BrailleTranslation(val cells: List<BrailleCell>) {
    val unsupportedCount: Int = cells.count { it.kind == BrailleCellKind.UNSUPPORTED }
}

internal fun brailleMask(dots: String): Int = dots.fold(0) { result, dot -> result or (1 shl (dot - '1')) }

internal fun unsupportedBrailleCell(point: Int): BrailleCell {
    val unicode = "U+${point.toString(16).uppercase().padStart(4, '0')}"
    return BrailleCell(0, "Unsupported character $unicode (${String(Character.toChars(point))})",
        BrailleCellKind.UNSUPPORTED)
}

/** Basic uncontracted UEB and Bharati Hindi forward translation. */
internal object BrailleReader {
    private val alphabet = listOf(
        "1", "12", "14", "145", "15", "124", "1245", "125", "24", "245",
        "13", "123", "134", "1345", "135", "1234", "12345", "1235", "234", "2345",
        "136", "1236", "2456", "1346", "13456", "1356"
    ).map(::mask)

    private data class Symbol(val label: String, val dots: List<Int>)

    private fun symbol(label: String, vararg patterns: String) = Symbol(label, patterns.map(::mask))

    private val punctuation = mapOf(
        ','.code to symbol("Comma", "2"),
        ';'.code to symbol("Semicolon", "23"),
        ':'.code to symbol("Colon", "25"),
        '.'.code to symbol("Period or decimal point", "256"),
        '!'.code to symbol("Exclamation mark", "235"),
        '?'.code to symbol("Question mark", "236"),
        '-'.code to symbol("Hyphen", "36"),
        '–'.code to symbol("Dash", "6", "36"),
        '—'.code to symbol("Dash", "6", "36"),
        '…'.code to symbol("Ellipsis", "256", "256", "256"),
        '('.code to symbol("Left parenthesis", "5", "126"),
        ')'.code to symbol("Right parenthesis", "5", "345"),
        '['.code to symbol("Left bracket", "46", "126"),
        ']'.code to symbol("Right bracket", "46", "345"),
        '{'.code to symbol("Left brace", "456", "126"),
        '}'.code to symbol("Right brace", "456", "345"),
        '/'.code to symbol("Slash", "456", "34"),
        '\\'.code to symbol("Backslash", "456", "16"),
        '@'.code to symbol("At sign", "4", "1"),
        '#'.code to symbol("Number sign in print", "456", "1456"),
        '&'.code to symbol("Ampersand", "4", "12346"),
        '%'.code to symbol("Percent", "46", "356"),
        '$'.code to symbol("Dollar", "4", "234"),
        '£'.code to symbol("Pound", "4", "123"),
        '€'.code to symbol("Euro", "4", "15"),
        '*'.code to symbol("Asterisk", "5", "35"),
        '+'.code to symbol("Plus sign", "5", "235"),
        '−'.code to symbol("Minus sign", "5", "36"),
        '='.code to symbol("Equals sign", "5", "2356"),
        '<'.code to symbol("Less than", "4", "126"),
        '>'.code to symbol("Greater than", "4", "345"),
        '_'.code to symbol("Underscore", "46", "36"),
        '°'.code to symbol("Degree sign", "45", "245"),
        '“'.code to symbol("Opening double quotation mark", "236"),
        '”'.code to symbol("Closing double quotation mark", "356"),
        '‘'.code to symbol("Opening single quotation mark", "6", "236")
    )

    private val apostrophe = symbol("Apostrophe", "3")
    private val closeSingle = symbol("Closing single quotation mark", "6", "356")
    private val openSingle = symbol("Opening single quotation mark", "6", "236")
    private val openDouble = symbol("Opening double quotation mark", "236")
    private val closeDouble = symbol("Closing double quotation mark", "356")
    private val neutralDouble = symbol("Nondirectional double quotation mark", "6", "2356")
    private val numberBoundary = "([{-–—\$£€+−=“‘\"".map { it.code }.toSet()

    fun translate(text: String, language: String = "en"): BrailleTranslation =
        if (language.startsWith("hi", ignoreCase = true)) HindiBraille.translate(text) else translateEnglish(text)

    fun hasDevanagari(text: String): Boolean = text.any { it.code in 0x0900..0x097F }

    internal fun translateEnglish(text: String): BrailleTranslation {
        val points = text.codePoints().toArray()
        val cells = mutableListOf<BrailleCell>()
        var numeric = false
        var capitalWord = false
        var insideSingleQuote = false
        var insideDoubleQuote = false

        fun add(pattern: String, description: String) {
            cells.add(BrailleCell(mask(pattern), description))
        }

        fun addSymbol(symbol: Symbol) {
            symbol.dots.forEachIndexed { index, dots ->
                val label = if (symbol.dots.size == 1) symbol.label else "${symbol.label}, part ${index + 1} of ${symbol.dots.size}"
                cells.add(BrailleCell(dots, label))
            }
        }

        fun beginNumber() {
            if (!numeric) add("3456", "Numeric indicator")
            numeric = true
        }

        for (index in points.indices) {
            val point = points[index]
            val previous = points.getOrNull(index - 1)
            val next = points.getOrNull(index + 1)
            if (capitalWord && !isUpper(point)) {
                if (isLower(point)) addSymbol(symbol("Capitals terminator", "6", "3"))
                capitalWord = false
            }

            when {
                isUpper(point) -> {
                    numeric = false
                    if (!capitalWord) {
                        capitalWord = next != null && isUpper(next)
                        if (capitalWord) addSymbol(symbol("Capital word indicator", "6", "6"))
                        else add("6", "Capital letter indicator")
                    }
                    cells.add(BrailleCell(alphabet[point - 'A'.code], "Letter ${point.toChar()}"))
                }
                isLower(point) -> {
                    if (numeric && point in 'a'.code..'j'.code) add("56", "Grade one letter indicator")
                    numeric = false
                    cells.add(BrailleCell(alphabet[point - 'a'.code], "Letter ${point.toChar()}"))
                }
                isDigit(point) -> {
                    beginNumber()
                    val digit = point - '0'.code
                    cells.add(BrailleCell(alphabet[(digit + 9) % 10], "Digit $digit"))
                }
                isSpace(point) -> {
                    numeric = false
                    cells.add(BrailleCell(0, if (point == '\n'.code) "Line break" else "Space", BrailleCellKind.SPACE))
                }
                point == '.'.code || point == ','.code -> {
                    // In an ordinary decimal such as .5 the numeric indicator comes first.
                    if (!numeric && next != null && isDigit(next) && isNumberBoundary(previous)) beginNumber()
                    addSymbol(punctuation.getValue(point))
                }
                point == '\''.code || point == '’'.code -> {
                    numeric = false
                    val betweenLetters = previous != null && next != null && isLetterOrDigit(previous) && isLetterOrDigit(next)
                    if (betweenLetters) addSymbol(apostrophe)
                    else if (insideSingleQuote) {
                        addSymbol(closeSingle)
                        insideSingleQuote = false
                    } else if (point == '\''.code && isNumberBoundary(previous) && next != null && isLetterOrDigit(next) &&
                        (index + 1 until points.size).any { points[it] == '\''.code }) {
                        addSymbol(openSingle)
                        insideSingleQuote = true
                    } else addSymbol(apostrophe)
                }
                point == '"'.code -> {
                    numeric = false
                    if (insideDoubleQuote) {
                        addSymbol(closeDouble)
                        insideDoubleQuote = false
                    } else if ((index + 1 until points.size).any { points[it] == '"'.code }) {
                        addSymbol(openDouble)
                        insideDoubleQuote = true
                    } else addSymbol(neutralDouble)
                }
                point in punctuation -> {
                    numeric = false
                    if (point == '?'.code && isNumberBoundary(previous)) add("56", "Grade one punctuation indicator")
                    addSymbol(punctuation.getValue(point))
                    if (point == '‘'.code) insideSingleQuote = true
                }
                else -> {
                    numeric = false
                    cells.add(unsupportedBrailleCell(point))
                }
            }
        }
        return BrailleTranslation(cells)
    }

    private fun mask(dots: String): Int = brailleMask(dots)
    private fun isUpper(point: Int) = point in 'A'.code..'Z'.code
    private fun isLower(point: Int) = point in 'a'.code..'z'.code
    private fun isDigit(point: Int) = point in '0'.code..'9'.code
    private fun isLetterOrDigit(point: Int) = isUpper(point) || isLower(point) || isDigit(point)
    private fun isSpace(point: Int) = Character.isWhitespace(point) || Character.isSpaceChar(point)
    private fun isNumberBoundary(point: Int?) = point == null || isSpace(point) || point in numberBoundary
}
