package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test

class BrailleReaderTest {
    @Test fun lettersUseStandardSixDotLayout() {
        val cells = BrailleReader.translate("abczw").cells
        assertEquals(listOf("1", "12", "14", "1356", "2456"), actualDots(cells))
        assertTrue(cells[2].raised(1))
        assertTrue(cells[2].raised(4))
        assertFalse(cells[2].raised(3))
        assertFalse(cells[2].raised(0))
        assertFalse(cells[2].raised(7))
        assertEquals('\u2809', cells[2].glyph)
    }

    @Test fun numericIndicatorPersistsAndLetterIndicatorEndsNumericMode() {
        assertEquals(listOf("3456", "1", "12", "245", "256", "15", "56", "1"),
            translate("120.5a"))
        assertEquals(listOf("3456", "256", "15", "", "3456", "1", "2", "245", "245"),
            translate(".5 1,00"))
        assertEquals(listOf("3456", "1", "456", "34", "3456", "14"), translate("1/3"))
    }

    @Test fun singleAndRepeatedCapitalIndicatorsRepresentMixedCase() {
        assertEquals(listOf("6", "125", "24", "", "6", "6", "1345", "1", "234", "1"),
            translate("Hi NASA"))
        assertEquals(listOf("6", "6", "1", "12", "6", "3", "14"), translate("ABc"))
    }

    @Test fun commonPunctuationCanUseMultipleCells() {
        assertEquals(listOf("5", "126", "1346", "5", "345", "", "3456", "1", "245", "46", "356"),
            translate("(x) 10%"))
        assertEquals(listOf("2", "23", "25", "256", "235", "236", "36", "3"), translate(",;:.!?-'"))
        assertEquals(listOf("56", "236"), translate("?"))
        assertEquals(listOf("236", "1", "356"), translate("\"a\""))
    }

    @Test fun unsupportedCodePointsKeepTheirOwnPositionDistinctFromSpaces() {
        val translated = BrailleReader.translate("a\uD83D\uDE00 éb")
        assertEquals(5, translated.cells.size)
        assertEquals(2, translated.unsupportedCount)
        assertEquals(BrailleCellKind.UNSUPPORTED, translated.cells[1].kind)
        assertTrue(translated.cells[1].description.contains("U+1F600"))
        assertEquals(BrailleCellKind.SPACE, translated.cells[2].kind)
        assertEquals(BrailleCellKind.UNSUPPORTED, translated.cells[3].kind)
        assertFalse((1..6).any { translated.cells[3].raised(it) })
        assertEquals("12", actualDots(translated.cells).last())
    }

    @Test fun emptyTextHasNoCells() {
        assertTrue(BrailleReader.translate("").cells.isEmpty())
    }

    private fun translate(text: String) = actualDots(BrailleReader.translate(text).cells)

    private fun actualDots(cells: List<BrailleCell>) = cells.map { cell ->
        (1..6).filter(cell::raised).joinToString("")
    }
}
