package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test

class HindiBrailleReaderTest {
    @Test fun ordinaryVowelsMatrasAndConsonantsFollowBharati21() {
        assertEquals(listOf("13", "24", "2345", "345", "12"), translate("किताब"))
        assertEquals(listOf("1345", "134", "4", "234", "2345", "15"), translate("नमस्ते"))
        assertEquals(listOf("1", "345", "24", "35", "136", "1256", "5", "1235", "15", "34", "135", "246"),
            translate("अआइईउऊऋएऐओऔ"))
        assertEquals(listOf("13", "1", "35"), translate("कई"))
        assertEquals(listOf("125", "3", "234"), translate("हँस"))
    }

    @Test fun halantAndNuktaUsePrefixCellsAndCommonConjunctsHaveDedicatedPatterns() {
        assertEquals(listOf("4", "13"), translate("क्"))
        assertEquals(listOf("4", "5", "13"), translate("क़्"))
        assertEquals(listOf("12345", "156"), translate("क्षज्ञ"))
        assertEquals(listOf("4", "12345"), translate("क्ष्"))
        assertEquals(listOf("4", "156"), translate("ज्ञ्"))
        assertEquals(listOf("4", "2345", "1235"), translate("त्र"))
        assertEquals(listOf("4", "13", "234"), translate("क्\u200Dस"))
    }

    @Test fun precomposedAndDecomposedHindiNuktaHaveSameCells() {
        assertEquals(translate("गाड़ी"), translate("गाड़ी"))
        assertEquals(translate("फ़ूल"), translate("फ़ूल"))
        assertEquals(listOf("12456", "5", "12456"), translate("ड़ढ़"))
        assertEquals(listOf("5", "124", "1256", "123"), translate("फ़ूल"))
        assertEquals(listOf("124", "1256", "123"), translate("फूल"))
    }

    @Test fun digitsUseBharatiDecimalAndDandaRules() {
        val expected = listOf("3456", "1", "12", "46", "15", "", "134", "35", "23456", "1235")
        assertEquals(expected, translate("१२.५ मीटर"))
        assertEquals(expected, translate("12.5 मीटर"))
        assertEquals(listOf("3456", "1", "2", "245", "245", "245"), translate("1,000"))
        assertEquals(listOf("3456", "1", "36", "12", "25", "14"), translate("1-2:3"))
        assertEquals(listOf("256", "256", "256"), translate("।॥"))
    }

    @Test fun latinWordsInHindiUseForeignLanguageIndicators() {
        assertEquals(listOf("13", "", "2", "6", "6", "1245", "1234", "234"), translate("क GPS"))
        assertEquals(listOf("2", "1", "", "2", "12", "", "2", "14"), translate("a b c"))
        assertEquals(listOf("2", "2", "1", "", "12", "", "14", "", "2", "145"), translate("a b c d"))
    }

    @Test fun unsupportedCodePointsArePreservedAndEnglishCodeRemainsExplicit() {
        val translated = BrailleReader.translate("क\uF04A\uD83D\uDE00অ", "hi-IN")
        assertEquals(3, translated.unsupportedCount)
        assertEquals(4, translated.cells.size)
        assertTrue(translated.cells[2].description.contains("U+1F600"))
        assertEquals(1, BrailleReader.translate("क", "en-IN").unsupportedCount)
        assertTrue(BrailleReader.hasDevanagari("A क"))
        assertFalse(BrailleReader.hasDevanagari("ABC"))
    }

    private fun translate(text: String) = BrailleReader.translate(text, "hi-IN").cells.map { cell ->
        (1..6).filter(cell::raised).joinToString("")
    }
}
