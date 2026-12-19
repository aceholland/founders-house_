package org.guideagent.core

import android.content.Context
import android.os.VibrationEffect
import android.os.Vibrator
import android.speech.tts.TextToSpeech
import java.util.Locale

class SpeechOutput(context: Context, private val profile: () -> Profile) : FeedbackOutput {
    private var ready = false
    private var pending: FeedbackEvent? = null
    private val tts = TextToSpeech(context.applicationContext) { status ->
        ready = status == TextToSpeech.SUCCESS
        pending?.let { show(it, true) }
    }

    override fun show(event: FeedbackEvent, interrupt: Boolean) {
        pending = event
        if (!profile().speech) {
            clear()
            return
        }
        if (!ready) return
        val language = Locale.forLanguageTag(profile().language)
        val voice = tts.voices.orEmpty().filter { !it.isNetworkConnectionRequired && TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features }
            .firstOrNull { it.locale == language }
            ?: tts.voices.orEmpty().firstOrNull {
                !it.isNetworkConnectionRequired && TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features && it.locale.language == language.language
            }
        if (voice == null || tts.setVoice(voice) != TextToSpeech.SUCCESS) {
            tts.stop()
            return
        }
        tts.speak(localizeAlert(event, profile().language), TextToSpeech.QUEUE_FLUSH, null, event.key)
    }

    override fun clear() {
        pending = null
        if (ready) tts.stop()
    }

    fun cancelAssistantSpeech() {
        if (pending?.key?.startsWith("assistant:") == true) clear()
    }

    fun close() {
        clear()
        tts.shutdown()
    }
}

@Suppress("DEPRECATION")
class VibrationOutput(context: Context, private val profile: () -> Profile) : FeedbackOutput {
    private val vibrator = context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
    fun hasVibrator(): Boolean = vibrator.hasVibrator()
    override fun show(event: FeedbackEvent, interrupt: Boolean) {
        vibrator.cancel()
        val timings = event.haptic.timings()
        if (profile().vibration && timings.isNotEmpty() && vibrator.hasVibrator()) {
            vibrator.vibrate(VibrationEffect.createWaveform(timings, -1))
        }
    }

    override fun clear() = vibrator.cancel()
}

class TextOutput : FeedbackOutput {
    var listener: ((FeedbackEvent?) -> Unit)? = null
        set(value) {
            field = value
            value?.invoke(current)
        }
    private var current: FeedbackEvent? = null

    override fun show(event: FeedbackEvent, interrupt: Boolean) {
        current = event
        listener?.invoke(event)
    }

    override fun clear() {
        current = null
        listener?.invoke(null)
    }
}

