package org.guideagent.core

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener

class SpeechOutput(context: Context, private val profile: () -> Profile) : FeedbackOutput {
    private data class SpeechRequest(
        val event: FeedbackEvent,
        val explicit: Boolean,
        val language: String?,
        val onUnavailable: ((String) -> Unit)?,
        val onSpoken: (() -> Unit)? = null
    )

    private val main = Handler(Looper.getMainLooper())
    private var initializationComplete = false
    private var ready = false
    private var closed = false
    @Volatile private var pending: SpeechRequest? = null
    internal val speaking get() = pending != null
    private var lastUtterance: String? = null
    private val tts = TextToSpeech(context.applicationContext) { status ->
        main.post { initialized(status) }
    }

    override fun show(event: FeedbackEvent, interrupt: Boolean) {
        speakEvent(SpeechRequest(event, false, null, null))
    }

    fun announceAssistant(event: FeedbackEvent, language: String? = null, onUnavailable: ((String) -> Unit)? = null) {
        speakEvent(SpeechRequest(event, false, language, onUnavailable))
    }

    fun speakExplicit(event: FeedbackEvent, language: String?, onUnavailable: ((String) -> Unit)?, onSpoken: (() -> Unit)?) {
        speakEvent(SpeechRequest(event, true, language, onUnavailable, onSpoken))
    }

    private fun initialized(status: Int) {
        if (closed) return
        initializationComplete = true
        ready = status == TextToSpeech.SUCCESS
        if (ready) tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) = Unit
            override fun onDone(utteranceId: String?) {
                main.post {
                    if (utteranceId != null && utteranceId == lastUtterance) {
                        val completed = pending
                        pending = null
                        lastUtterance = null
                        completed?.onSpoken?.invoke()
                    }
                }
            }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) { reportSynthesisError(utteranceId) }
            override fun onError(utteranceId: String?, errorCode: Int) { reportSynthesisError(utteranceId) }
        })
        pending?.let(::speakEvent)
    }

    private fun speakEvent(request: SpeechRequest) {
        if (closed) {
            request.onUnavailable?.invoke("Offline speech is unavailable.")
            return
        }
        if (pending !== request) {
            notifyInterrupted(pending)
            lastUtterance = null
        }
        pending = request
        if (!profile().speech && !request.explicit) {
            clear()
            return
        }
        if (!initializationComplete) return
        if (!ready) {
            fail(request, "Offline text-to-speech engine unavailable.")
            return
        }
        val language = request.language ?: profile().language
        val voice = runCatching {
            chooseOfflineVoice(tts.voices.orEmpty(), language, { it.locale }) {
                !it.isNetworkConnectionRequired && TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features.orEmpty()
            }
        }.getOrNull()
        if (voice == null || runCatching { tts.setVoice(voice) }.getOrNull() != TextToSpeech.SUCCESS) {
            fail(request, "Offline ${speechLanguageName(language)} voice unavailable. Check Android text-to-speech settings.")
            return
        }
        val chunks = speechChunks(localizeAlert(request.event, language), TextToSpeech.getMaxSpeechInputLength())
        for ((index, chunk) in chunks.withIndex()) {
            val utterance = if (chunks.size == 1) request.event.key else "${request.event.key}#chunk-$index"
            if (index == chunks.lastIndex) lastUtterance = utterance
            val mode = if (index == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD
            if (runCatching { tts.speak(chunk, mode, null, utterance) }.getOrNull() != TextToSpeech.SUCCESS) {
                fail(request, "Offline ${speechLanguageName(language)} speech could not start. Check Android text-to-speech settings.")
                return
            }
        }
    }

    private fun reportSynthesisError(utteranceId: String?) {
        main.post {
            val request = pending ?: return@post
            val language = request.language ?: profile().language
            val key = request.event.key
            if (utteranceId == key || utteranceId?.startsWith("$key#chunk-") == true) {
                fail(request, "Offline ${speechLanguageName(language)} speech failed. Check Android text-to-speech settings.")
            }
        }
    }

    private fun fail(request: SpeechRequest, message: String) {
        if (pending !== request) return
        pending = null
        lastUtterance = null
        if (ready) tts.stop()
        request.onUnavailable?.invoke(message)
    }

    private fun notifyInterrupted(request: SpeechRequest?) {
        if (request?.onSpoken != null) main.post { request.onUnavailable?.invoke("The spoken prompt was interrupted.") }
    }

    override fun clear() {
        notifyInterrupted(pending)
        pending = null
        lastUtterance = null
        if (ready) tts.stop()
    }

    fun cancelAssistantSpeech() {
        if (pending?.event?.key?.startsWith("assistant:") == true) clear()
    }

    fun close() {
        closed = true
        clear()
        tts.shutdown()
    }
}

@Suppress("DEPRECATION")
class VibrationOutput(context: Context, private val profile: () -> Profile) : FeedbackOutput {
    private val vibrator = context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
    fun hasVibrator(): Boolean = vibrator.hasVibrator()
    fun pulse(milliseconds: Long) {
        if (vibrator.hasVibrator()) {
            vibrator.cancel()
            vibrator.vibrate(VibrationEffect.createOneShot(milliseconds.coerceIn(20L, 1000L),
                VibrationEffect.DEFAULT_AMPLITUDE))
        }
    }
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

