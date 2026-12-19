package org.guideagent.modules.sound

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import android.content.Intent
import android.util.TypedValue
import android.view.View
import android.widget.TextView
import org.guideagent.core.AdditionalTool
import org.guideagent.core.FeedbackEvent
import org.guideagent.ui.ToolActivity
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Reads the two attributed PCM WAVE test recordings and averages input frames into a 16 kHz mono stream. */
private fun demoPcm(bytes: ByteArray): FloatArray {
    val buffer = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
    var channels = 0
    var rate = 0
    var bits = 0
    var offset = 12
    while (offset + 8 <= bytes.size) {
        val type = String(bytes, offset, 4, Charsets.US_ASCII)
        val length = buffer.getInt(offset + 4)
        val start = offset + 8
        require(length >= 0 && length <= bytes.size - start)
        if (type == "fmt ") {
            channels = buffer.getShort(start + 2).toInt()
            rate = buffer.getInt(start + 4)
            bits = buffer.getShort(start + 14).toInt()
        }
        if (type == "data") {
            require(channels > 0 && rate >= 16_000 && bits in setOf(8, 16, 24))
            val stride = channels * (bits / 8)
            val frames = length / stride
            return FloatArray((frames.toLong() * 16_000 / rate).toInt()) { i ->
                val from = (i.toLong() * rate / 16_000).toInt()
                val to = ((i + 1L) * rate / 16_000).toInt()
                var sum = 0.0
                for (frame in from until to) for (ch in 0 until channels) {
                    val p = start + frame * stride + ch * (bits / 8)
                    sum += when (bits) {
                        8 -> ((bytes[p].toInt() and 255) - 128) / 128.0
                        16 -> buffer.getShort(p) / 32768.0
                        else -> ((bytes[p+2].toInt() shl 16) or ((bytes[p+1].toInt() and 255) shl 8) or
                            (bytes[p].toInt() and 255)) / 8388608.0
                    }
                }
                (sum / ((to - from) * channels)).toFloat()
            }
        }
        offset = start + length + length % 2
    }
    error("Missing PCM data in supplied WAVE")
}

@RunWith(AndroidJUnit4::class)
class RecordedAlertAndroidTest {
    @Test fun recordedSirenAndHornProduceTheirOwnAlertsAtDefaultSensitivity() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val results = mutableMapOf<SoundType, FeedbackEvent?>()
        YamnetClassifier(instrumentation.targetContext).use { model ->
            for (type in listOf(SoundType.SIREN, SoundType.HORN)) {
                val name = type.name.lowercase() + ".wav"
                val pcm = instrumentation.context.assets.open(name).use { demoPcm(it.readBytes()) }
                val alerts = SoundAlerts()
                var peak = 0f
                for (begin in 0..(pcm.size - 15_600) step 7_800) {
                    val scores = model.scores(pcm.copyOfRange(begin, begin + 15_600))
                    peak = maxOf(peak, type.labels.maxOf { scores[it] ?: 0f })
                    val events = alerts.classify(scores, 0.5f, begin / 16L)
                    events.firstOrNull { it.haptic == type.haptic }?.let { results[type] = it }
                }
                android.util.Log.i("GuideAgentTest", "$name expected ${type.name}, peak $peak, alert ${results[type]?.message}")
            }
        }
        for (type in listOf(SoundType.SIREN, SoundType.HORN)) assertEquals(type.message, results[type]?.message)
        assertFalse(SoundType.SIREN.haptic.timings().contentEquals(SoundType.HORN.haptic.timings()))
        val ctx = instrumentation.targetContext
        val intent = Intent(ctx, ToolActivity::class.java).putExtra(ToolActivity.EXTRA_TOOL, AdditionalTool.SOUND_TRAINER.name)
        ActivityScenario.launch<ToolActivity>(intent).use { screen ->
            screen.onActivity { host ->
                val runtime = host.runtime
                val prior = runtime.profile
                try {
                    runtime.updateProfile(prior.copy(language = "en-IN", speech = false, largeText = true, vibration = true))
                    for (event in results.values.filterNotNull()) {
                        runtime.feedback.replace("sound", listOf(event))
                        val matching = ArrayList<View>()
                        host.window.decorView.findViewsWithText(matching, event.message, View.FIND_VIEWS_WITH_TEXT)
                        val large = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 21f, host.resources.displayMetrics)
                        assertTrue("The detected sound should appear as a visible large alert",
                            matching.filterIsInstance<TextView>().any { it.isShown && it.text == event.message && it.textSize >= large })
                    }
                } finally {
                    runtime.feedback.clear("sound")
                    runtime.updateProfile(prior)
                }
            }
        }
    }
}
