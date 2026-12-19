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
import org.guideagent.modules.extended.VoiceModels

sealed interface VoiceOutcome {
    data class Transcript(val text: String) : VoiceOutcome
    data class Failure(val message: String) : VoiceOutcome
}

/** One user-initiated utterance. Both recognition paths run locally. */
class OfflineVoiceInput(context: Context) {
    private val appContext = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var timeout: Runnable? = null
    private var bundled: BundledVoiceInput? = null
    val active: Boolean get() = recognizer != null || bundled != null

    fun isAvailable(language: String): Boolean = supportsBundled(language) || hasSystemRecognizer()

    private fun supportsBundled(language: String) =
        language.substringBefore('-').equals("en", true) && VoiceModels.isSupported(appContext)

    private fun hasSystemRecognizer(): Boolean = Build.VERSION.SDK_INT >= 31 && runCatching {
        SpeechRecognizer.isOnDeviceRecognitionAvailable(appContext)
    }.getOrDefault(false)

    fun listen(language: String, status: (String) -> Unit, complete: (VoiceOutcome) -> Unit) {
        if (active) return
        if (appContext.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            complete(VoiceOutcome.Failure("Microphone permission is required for voice requests."))
            return
        }
        fun useBundled() {
            cancel()
            if (!supportsBundled(language)) {
                val message = if (language.startsWith("en", true)) VoiceModels.UNSUPPORTED_MESSAGE
                    else "This language needs an Android offline speech pack. You can type or switch to English."
                complete(VoiceOutcome.Failure(message))
                return
            }
            val capture = BundledVoiceInput(appContext)
            bundled = capture
            status("Preparing offline English recognition…")
            capture.start(ready = {
                if (bundled === capture) status("Listening on-device. Speak now.")
            }, complete = { outcome ->
                if (bundled === capture) {
                    bundled = null
                    complete(outcome)
                }
            })
        }
        if (Build.VERSION.SDK_INT < 31 || !hasSystemRecognizer()) return useBundled()
        val service = try {
            SpeechRecognizer.createOnDeviceSpeechRecognizer(appContext)
        } catch (_: RuntimeException) {
            return useBundled()
        }
        recognizer = service
        var ready = false
        fun finish(outcome: VoiceOutcome) {
            if (recognizer !== service) return
            cancel()
            complete(outcome)
        }

        try {
            service.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    if (recognizer !== service) return
                    ready = true
                    status("Listening on-device. Speak your request.")
                }
                override fun onBeginningOfSpeech() = Unit
                override fun onRmsChanged(rmsdB: Float) = Unit
                override fun onBufferReceived(buffer: ByteArray?) = Unit
                override fun onEndOfSpeech() {
                    if (recognizer === service) status("Understanding your speech…")
                }
                override fun onError(error: Int) {
                    if (recognizer !== service) return
                    if (!ready && supportsBundled(language) && error in setOf(
                            SpeechRecognizer.ERROR_CLIENT, SpeechRecognizer.ERROR_NETWORK,
                            SpeechRecognizer.ERROR_NETWORK_TIMEOUT)) return useBundled()
                    when (error) {
                        SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE,
                        SpeechRecognizer.ERROR_SERVER_DISCONNECTED, SpeechRecognizer.ERROR_SERVER -> useBundled()
                        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
                            finish(VoiceOutcome.Failure("I couldn't understand that. Try speaking again or type your request."))
                        else -> finish(VoiceOutcome.Failure("Offline recognition stopped. Check microphone access and try again."))
                    }
                }
                override fun onResults(results: Bundle?) {
                    val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull()?.trim()?.take(240)
                    finish(if (text.isNullOrBlank()) VoiceOutcome.Failure("I didn't catch that request.")
                        else VoiceOutcome.Transcript(text))
                }
                override fun onPartialResults(partialResults: Bundle?) = Unit
                override fun onEvent(eventType: Int, params: Bundle?) = Unit
            })
            timeout = Runnable {
                if (recognizer !== service) return@Runnable
                if (!ready && supportsBundled(language)) useBundled()
                else finish(VoiceOutcome.Failure("Voice request timed out. Try again or type your request."))
            }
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
            if (recognizer === service) useBundled()
        }
    }

    fun cancel() {
        bundled?.cancel()
        bundled = null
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
