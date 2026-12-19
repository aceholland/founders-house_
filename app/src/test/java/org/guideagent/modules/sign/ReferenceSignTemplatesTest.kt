package org.guideagent.modules.sign

import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.nio.ByteBuffer

class ReferenceSignTemplatesTest {
    private val body = SIGN_POSE_POINTS.map { index ->
        when (index) {
            11 -> SignPoint(-0.5f, 0f, 0f)
            12 -> SignPoint(0.5f, 0f, 0f)
            else -> SignPoint(0f, 0.4f, 0f)
        }
    }

    private fun clip(offset: Float = 0f) = SignClip(List(SIGN_FRAME_COUNT) { index ->
        val hand = SignHand(SignPoint(-0.5f + offset + index * 0.012f, 0.3f, 0f), 0.23f,
            List(SIGN_HAND_JOINTS) { joint -> SignPoint(joint * 0.03f, -joint * 0.04f, 0f) })
        SignFrame(hand, null, body)
    }, 1_500)

    @Test fun referenceFallbackIsConservativeAndDeclinesAmbiguity() {
        val one = ReferenceSignTemplate("Hello", listOf(clip()))
        val distinct = ReferenceSignTemplate("Doctor", listOf(clip(1.4f)))
        val accepted = requireNotNull(matchSignVocabulary(clip(0.02f), emptyList(), listOf(one, distinct)))
        assertEquals("Hello", accepted.label)
        assertEquals(SignRecognitionSource.INCLUDE, accepted.source)
        assertNull(matchSignVocabulary(clip(0.8f), emptyList(), listOf(one, distinct)))
        val ambiguous = ReferenceSignTemplate("Similar", listOf(clip(0.04f)))
        assertNull(matchSignVocabulary(clip(0.02f), emptyList(), listOf(one, ambiguous)))
        assertNull(matchSignVocabulary(SignClip(emptyList(), 0), emptyList(), listOf(one)))
        val variations = ReferenceSignTemplate("Variant", listOf(clip(), clip(1.4f)))
        assertEquals("Variant", matchSignVocabulary(clip(), emptyList(), listOf(variations))?.label)
    }

    @Test fun referenceDistanceHandlesIntermittentTrackingButDeclinesAConflictingHandSide() {
        val clean = clip()
        val twoHands = clean.copy(frames = clean.frames.map { frame ->
            val right = frame.left!!.copy(wrist = SignPoint(0.6f, 0.3f, 0f))
            frame.copy(right = right)
        })
        val intermittent = twoHands.copy(frames = twoHands.frames.mapIndexed { index, frame ->
            val left = frame.left!!.copy(wrist = frame.left.wrist + SignPoint(0.01f, 0f, 0.15f))
            frame.copy(left = left, right = if (index % 4 == 0) null else frame.right)
        })
        val reference = ReferenceSignTemplate("Two hands", listOf(twoHands))
        assertEquals("Two hands", matchSignVocabulary(intermittent, emptyList(), listOf(reference))?.label)
        val otherSide = clean.copy(frames = clean.frames.map { it.copy(right = it.left, left = null) })
        assertNull(matchSignVocabulary(otherSide, emptyList(), listOf(ReferenceSignTemplate("Left only", listOf(clean)))))
    }

    @Test fun taughtPhrasesKeepPriorityAndPersonalAmbiguityCannotBeBypassed() {
        val taught = LearnedSign(1, "Personal label", listOf(clip(), clip(0.02f)))
        val reference = ReferenceSignTemplate("Different reference label", listOf(clip()))
        val result = requireNotNull(matchSignVocabulary(clip(), listOf(taught), listOf(reference)))
        assertEquals("Personal label", result.label)
        assertEquals(SignRecognitionSource.PERSONAL, result.source)
        val competing = LearnedSign(2, "Another personal label", listOf(clip(0.01f), clip(0.03f)))
        assertNull(matchSignVocabulary(clip(0.01f), listOf(taught, competing), listOf(reference)))
    }

    @Test fun referencePayloadDecodesWithoutRelaxingPrivateEnrollmentRequirements() {
        val payload = encodeSignTemplates(listOf(clip(), clip(0.02f)))
        val single = payload.copyOf(8 + (payload.size - 8) / 2)
        ByteBuffer.wrap(single).putInt(4, 1)
        assertNull(decodeSignTemplates(single))
        assertNotNull(decodeSignTemplates(single, minimumExamples = 1))
        val stream = ByteArrayOutputStream()
        DataOutputStream(stream).use { output ->
            output.writeInt(0x47535231)
            output.writeInt(1)
            val name = "hello".toByteArray(Charsets.UTF_8)
            output.writeInt(name.size)
            output.write(name)
            output.writeInt(payload.size)
            output.write(payload)
        }
        val decoded = requireNotNull(decodeReferenceTemplates(stream.toByteArray()))
        assertEquals("hello", decoded.single().label)
        assertEquals(2, decoded.single().examples.size)
        assertNull(decodeReferenceTemplates(stream.toByteArray().copyOf(20)))
    }

    @Test fun packagedAuthenticTemplatesAreValidAndNeverSelfMatchToAnotherLabel() {
        val relative = "src/main/assets/sign_reference/reference_templates.bin"
        val file = listOf(File(relative), File("app/$relative")).firstOrNull { it.isFile }
        assertNotNull("Packaged reference template asset missing", file)
        val templates = requireNotNull(decodeReferenceTemplates(file!!.readBytes()))
        assertTrue(templates.size >= 15)
        var accepted = 0
        for (template in templates) {
            assertTrue(template.examples.all { it.valid() })
            for (example in template.examples) {
                val match = matchSignVocabulary(example, emptyList(), templates)
                if (match != null) {
                    assertEquals(signLabelKey(template.label), signLabelKey(match.label))
                    accepted++
                }
            }
        }
        assertTrue("Most authentic examples should match themselves with conservative ambiguity checks", accepted >= 15)
    }
}
