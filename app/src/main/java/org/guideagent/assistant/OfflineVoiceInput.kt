package org.guideagent.assistant

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

sealed interface VoiceOutcome {
    data class Transcript(val text: String) : VoiceOutcome
    data class Failure(val message: String) : VoiceOutcome
}

/** One user-initiated utterance, through Android's explicitly on-device recognizer. */
class OfflineVoiceInput(context: Context) {
    private val appContext = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var timeout: Runnable? = null
    val active: Boolean get() = recognizer != null

    fun isAvailable(): Boolean = Build.VERSION.SDK_INT >= 31 && runCatching {
        SpeechRecognizer.isOnDeviceRecognitionAvailable(appContext)
    }.getOrDefault(false)

    fun listen(language: String, status: (String) -> Unit, complete: (VoiceOutcome) -> Unit) {
        if (active) return
        if (Build.VERSION.SDK_INT < 31 || !isAvailable()) {
            complete(VoiceOutcome.Failure("Offline speech recognition is unavailable on this phone. Type your request or choose a suggested action."))
            return
        }
        if (appContext.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            complete(VoiceOutcome.Failure("Microphone permission is required for voice requests."))
            return
        }
        val service = try {
            SpeechRecognizer.createOnDeviceSpeechRecognizer(appContext)
        } catch (_: RuntimeException) {
            complete(VoiceOutcome.Failure("The on-device speech recognizer could not start. Use text or a suggested action."))
            return
        }
        recognizer = service
        fun finish(outcome: VoiceOutcome) {
            if (recognizer !== service) return
            cancel()
            complete(outcome)
        }

        try {
            service.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    if (recognizer === service) status("Listening on-device. Speak your request.")
                }
                override fun onBeginningOfSpeech() = Unit
                override fun onRmsChanged(rmsdB: Float) = Unit
                override fun onBufferReceived(buffer: ByteArray?) = Unit
                override fun onEndOfSpeech() {
                    if (recognizer === service) status("Understanding your speech…")
                }
                override fun onError(error: Int) = finish(VoiceOutcome.Failure(when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
                        "I couldn't understand that. Try speaking again or type your request."
                    SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ->
                        "An offline speech pack for your selected language is needed. Use text for now."
                    else -> "Offline voice recognition stopped. Try again or type your request."
                }))
                override fun onResults(results: Bundle?) {
                    val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull()?.trim()?.take(240)
                    finish(if (text.isNullOrBlank()) VoiceOutcome.Failure("I didn't catch that request.")
                        else VoiceOutcome.Transcript(text))
                }
                override fun onPartialResults(partialResults: Bundle?) = Unit
                override fun onEvent(eventType: Int, params: Bundle?) = Unit
            })
            timeout = Runnable { finish(VoiceOutcome.Failure("Voice request timed out. Try again or type your request.")) }
                .also { main.postDelayed(it, 15_000) }
            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
                putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            }
            status("Starting on-device voice recognition…")
            service.startListening(intent)
        } catch (_: RuntimeException) {
            finish(VoiceOutcome.Failure("The on-device recognizer is unavailable. Type your request instead."))
        }
    }

    fun cancel() {
        val service = recognizer
        recognizer = null
        timeout?.let { main.removeCallbacks(it) }
        timeout = null
        if (service != null) {
            runCatching { service.cancel() }
            runCatching { service.destroy() }
        }
    }
}
