package org.guideagent.assistant

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.guideagent.core.Mode
import org.guideagent.modules.extended.VoiceModels
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.vosk.Model
import org.vosk.Recognizer
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

@RunWith(AndroidJUnit4::class)
class BundledVoiceAndroidTest {
    @Test fun englishDecoderHandlesDeviceCompatibilityAndRejectsSilence() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val mode = InstrumentationRegistry.getArguments().getString("syntheticMode")
        if (!VoiceModels.isSupported(context)) {
            assertTrue("Synthetic decoding requires a native ABI", mode == null)
            val failure = runCatching { VoiceModels.speechPath(context) { true } }.exceptionOrNull()
            assertEquals(VoiceModels.UNSUPPORTED_MESSAGE, failure?.message)
            return
        }
        val path = VoiceModels.speechPath(context) { true }
        Model(path.absolutePath).use { model ->
            assertEquals("", decode(model, ShortArray(32_000)))
            // Optional offline fixture, 16 kHz mono signed little-endian PCM. No microphone is opened.
            if (mode == null) return@use
            val fixture = File(context.cacheDir, "guide-test-synthetic.pcm")
            assertTrue("Supply synthetic PCM in the target app cache", fixture.length() in 2L..480_000L)
            val raw = ByteBuffer.wrap(fixture.readBytes()).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
            val samples = ShortArray(raw.remaining())
            raw.get(samples)
            val text = decode(model, samples)
            android.util.Log.i("BundledVoiceTest", "Synthetic speech decoded as '$text'")
            assertEquals("Decoded as '$text'", AssistantCommand.UseTool(Mode.valueOf(mode)), AssistantCommands.parse(text))
        }
    }

    private fun decode(model: Model, samples: ShortArray): String {
        Recognizer(model, 16_000f).use { decoder ->
            for (offset in samples.indices step 3_200) {
                val block = samples.copyOfRange(offset, minOf(offset + 3_200, samples.size))
                if (decoder.acceptWaveForm(block, block.size)) {
                    val text = JSONObject(decoder.result).optString("text").trim()
                    if (text.isNotEmpty()) return text
                }
            }
            return JSONObject(decoder.finalResult).optString("text").trim()
        }
    }
}
