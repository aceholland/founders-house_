package org.guideagent.modules.sign

import org.junit.Assert.*
import org.junit.Test

class SignTemplatesTest {
    private fun rawHand(wrist: SignPoint) = List(SIGN_HAND_JOINTS) { index ->
        if (index == 0) wrist else wrist + SignPoint((index % 5) * 0.009f,
            -0.025f - (index / 5) * 0.014f, (index % 3) * 0.005f)
    }

    @Test fun normalizesHandShapeAndBodyAcrossTranslationAndScale() {
        val rawPose = MutableList(33) { ObservedSignPoint(SignPoint(0.5f, 0.45f, 0f), 1f) }
        rawPose[11] = ObservedSignPoint(SignPoint(0.35f, 0.4f, 0f), 1f)
        rawPose[12] = ObservedSignPoint(SignPoint(0.65f, 0.4f, 0f), 1f)
        rawPose[15] = ObservedSignPoint(SignPoint(0.28f, 0.56f, -0.05f), 1f)
        rawPose[16] = ObservedSignPoint(SignPoint(0.72f, 0.56f, -0.05f), 1f)
        val left = rawHand(rawPose[15].point)
        val right = rawHand(rawPose[16].point)
        val first = requireNotNull(normalizeSignFrame(rawPose, listOf(right, left)))
        val offset = SignPoint(0.11f, 0.07f, 0.1f)
        fun transformed(point: SignPoint) = point * 1.2f + offset
        val second = requireNotNull(normalizeSignFrame(
            rawPose.map { ObservedSignPoint(transformed(it.point), it.visibility) },
            listOf(left.map(::transformed), right.map(::transformed))))
        assertNotNull(first.left)
        assertNotNull(first.right)
        assertEquals(first.left!!.wrist.x, second.left!!.wrist.x, 0.0001f)
        assertEquals(first.right!!.shape[12].y, second.right!!.shape[12].y, 0.0001f)
        assertNull(normalizeSignFrame(rawPose.toMutableList().apply {
            this[11] = this[11].copy(visibility = 0.1f)
        }, listOf(left)))
    }

    private val body = SIGN_POSE_POINTS.map { index -> when (index) {
        11 -> SignPoint(-0.5f, 0f, 0f)
        12 -> SignPoint(0.5f, 0f, 0f)
        else -> SignPoint(0f, 0.4f, 0f)
    } }

    private fun frame(motion: Float, offset: Float = 0f, rightHand: Boolean = false): SignFrame {
        val hand = SignHand(SignPoint(-0.6f + motion * 0.4f + offset, 0.5f, -0.2f), 0.25f,
            List(SIGN_HAND_JOINTS) { index -> SignPoint(index * 0.035f, -index * 0.05f, 0.05f) })
        return SignFrame(if (rightHand) null else hand, if (rightHand) hand else null, body)
    }

    private fun clip(offset: Float = 0f, rightHand: Boolean = false) =
        SignClip(List(SIGN_FRAME_COUNT) { frame(it.toFloat() / (SIGN_FRAME_COUNT - 1), offset, rightHand) }, 1_500)

    @Test fun clipResamplingUsesTimestampsAndRejectsPoorTracking() {
        val frames = (0..9).map { index -> TimedSignFrame(index * 150L, frame(index / 9f)) }
        val clip = requireNotNull(makeSignClip(frames))
        assertEquals(SIGN_FRAME_COUNT, clip.frames.size)
        assertEquals(1_350, clip.durationMs)
        assertEquals(frames.first().frame!!.left!!.wrist.x, clip.frames.first().left!!.wrist.x, 0.0001f)
        assertEquals(frames.last().frame!!.left!!.wrist.x, clip.frames.last().left!!.wrist.x, 0.0001f)
        assertNull(makeSignClip(frames.take(4)))
        assertNull(makeSignClip(frames.mapIndexed { index, item ->
            if (index >= 5) item.copy(timeMs = item.timeMs + 1_000) else item
        }))
    }

    @Test fun matchesOnlySupportedUniqueTemplates() {
        val hello = LearnedSign(1, "Hello", listOf(clip(), clip(0.02f)))
        val other = LearnedSign(2, "Other", listOf(clip(1.4f), clip(1.45f)))
        assertTrue(compatibleSignExample(hello.examples, clip(0.03f)))
        assertFalse(compatibleSignExample(hello.examples, clip(1.4f)))
        assertEquals(1L, matchLearnedSign(clip(0.01f), listOf(hello, other))!!.sign.id)
        assertNull(matchLearnedSign(clip(rightHand = true), listOf(hello, other)))
        val ambiguous = LearnedSign(3, "Similar", listOf(clip(0.01f), clip(0.03f)))
        assertNull(matchLearnedSign(clip(0.01f), listOf(hello, ambiguous)))
        val poorlyTaught = LearnedSign(4, "Mixed", listOf(clip(), clip(1.4f)))
        assertNull(matchLearnedSign(clip(), listOf(poorlyTaught)))
    }

    @Test fun privateTemplateEncodingRoundTripsDerivedFeatures() {
        val original = listOf(clip(), clip(0.05f))
        val encoded = encodeSignTemplates(original)
        val restored = requireNotNull(decodeSignTemplates(encoded))
        assertEquals(original.size, restored.size)
        assertEquals(original[0].durationMs, restored[0].durationMs)
        assertEquals(0f, signClipDistance(original[0], restored[0]), 0.0001f)
        assertNull(decodeSignTemplates(encoded.copyOf(20)))
    }

    @Test fun phraseKeysAllowCaseAndSurroundingPunctuationButNeverPartialWords() {
        assertEquals(signLabelKey("Good morning"), signLabelKey("  GOOD   MORNING! "))
        assertNotEquals(signLabelKey("Good morning"), signLabelKey("Good morning everyone"))
        assertTrue(validSignLabel("नमस्ते"))
        assertFalse(validSignLabel("..."))
    }
}
