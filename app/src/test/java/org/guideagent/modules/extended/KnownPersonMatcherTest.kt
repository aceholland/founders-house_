package org.guideagent.modules.extended

import org.junit.Assert.*
import org.junit.Test

class KnownPersonMatcherTest {
    private fun vector(first: Float, second: Float = 0f) =
        FloatArray(KnownPersonMatcher.DIMENSIONS).apply { this[0] = first; this[1] = second }

    @Test fun enrollmentRequiresThreeConsistentSamples() {
        val template = KnownPersonMatcher.enroll(listOf(vector(1f), vector(1f, 0.1f), vector(1f, -0.1f)))!!
        assertEquals(1f, template.sumOf { (it * it).toDouble() }.toFloat(), 0.0001f)
        assertNull(KnownPersonMatcher.enroll(listOf(vector(1f), vector(1f))))
        assertNull(KnownPersonMatcher.enroll(listOf(vector(1f), vector(0f, 1f), vector(1f))))
    }

    @Test fun returnsOnlyConfidentSeparatedEnrolledCandidates() {
        val alice = KnownPersonTemplate("Alice", 1, vector(1f))
        val bob = KnownPersonTemplate("Bob", 2, vector(0f, 1f))
        assertEquals("Alice", KnownPersonMatcher.possibleMatch(vector(1f, 0.05f), listOf(alice, bob))?.name)
        assertNull(KnownPersonMatcher.possibleMatch(vector(1f, 1f), listOf(alice, bob)))
        assertNull(KnownPersonMatcher.possibleMatch(vector(0f, -1f), listOf(alice, bob)))
        assertNull(KnownPersonMatcher.possibleMatch(vector(Float.NaN), listOf(alice)))
        assertNull(KnownPersonMatcher.possibleMatch(vector(1f), emptyList()))
    }
}
