package org.guideagent.modules.sound

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import org.guideagent.core.AgentRuntime
import org.guideagent.core.FeedbackEvent
import org.guideagent.core.Haptic
import org.guideagent.core.Priority

/**
 * An opt-in, time-limited sequence of foreground, on-device utterance sessions.
 * Android's recognizer may stop or leave gaps between utterances. It is never
 * replaced by a network-capable recognition service.
 */
internal class OnDeviceNameListener(
    context: Context,
    private val runtime: AgentRuntime,
    private val status: (String) -> Unit,
    private val heard: () -> Unit,
    private val ended: (String) -> Unit
) {
    private val appContext = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var notifications: NameNotifications? = null
    private var language = "en-IN"
    private var generation = 0
    private var busyRetries = 0
    private var timeout: Runnable? = null
    private var restart: Runnable? = null
    private var deadline: Runnable? = null
    private var clearAlert: Runnable? = null

    fun isAvailable(): Boolean = Build.VERSION.SDK_INT >= 31 && runCatching {
        SpeechRecognizer.isOnDeviceRecognitionAvailable(appContext)
    }.getOrDefault(false)

    fun start(phrase: NamePhrase, language: String) {
        stop()
        if (!isAvailable()) {
            ended("Name listening needs Android 12 or later and an available on-device recognizer.")
            return
        }
        if (appContext.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            ended("Microphone permission is required for name listening.")
            return
        }
        this.language = language
        notifications = NameNotifications(phrase)
        busyRetries = 0
        val token = generation
        deadline = Runnable {
            if (token == generation) finishListening("Name listening ended after five minutes. Start again whenever needed.")
        }.also { main.postDelayed(it, TOTAL_TIME_MS) }
        status("Starting on-device name listening…")
        begin(token)
    }

    @SuppressLint("MissingPermission")
    private fun begin(token: Int) {
        if (token != generation || notifications == null) return
        if (Build.VERSION.SDK_INT < 31) {
            finishListening("Name listening requires Android 12 or later.")
            return
        }
        val service = try {
            SpeechRecognizer.createOnDeviceSpeechRecognizer(appContext)
        } catch (_: RuntimeException) {
            finishListening("The on-device recognizer could not start on this phone.")
            return
        }
        recognizer = service
        val startedAt = SystemClock.elapsedRealtime()

        fun current() = token == generation && recognizer === service
        fun again(delayMs: Long = 1_000) {
            if (!current()) return
            releaseRecognizer()
            // Leave a short interval even if the service exits almost immediately.
            val gap = maxOf(delayMs, 2_500 - (SystemClock.elapsedRealtime() - startedAt))
            restart = Runnable { begin(token) }.also { main.postDelayed(it, gap) }
        }

        try {
            service.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    if (current()) status("Listening for your name on-device.")
                }
                override fun onBeginningOfSpeech() = Unit
                override fun onRmsChanged(rmsdB: Float) = Unit
                override fun onBufferReceived(buffer: ByteArray?) = Unit
                override fun onEndOfSpeech() = Unit

                override fun onResults(results: Bundle?) {
                    if (!current()) return
                    busyRetries = 0
                    val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                    val confidence = results?.getFloatArray(SpeechRecognizer.CONFIDENCE_SCORES)?.firstOrNull()
                    val notify = text != null && notifications?.shouldNotify(text, confidence,
                        SystemClock.elapsedRealtime()) == true
                    if (notify) {
                        // The configured phrase and other ambient text are never copied into history.
                        runtime.feedback.replace(SOURCE, listOf(FeedbackEvent("name-heard", Priority.INFO,
                            "Your name or phrase was heard.", 0.20f, Haptic.TOUCH_ATTENTION)))
                        clearAlert?.let { main.removeCallbacks(it) }
                        clearAlert = Runnable { runtime.feedback.clear(SOURCE) }.also {
                            main.postDelayed(it, 4_000)
                        }
                        heard()
                        status("Name or phrase heard. Listening will resume.")
                        again(3_000)
                    } else again()
                }

                override fun onError(error: Int) {
                    if (!current()) return
                    when (error) {
                        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> {
                            busyRetries = 0
                            again()
                        }
                        SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> {
                            if (busyRetries++ == 0) {
                                status("The recognizer is busy. Retrying…")
                                again(2_000)
                            }
                            else finishListening("The on-device recognizer is busy. Start name listening again later.")
                        }
                        SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ->
                            finishListening("Install an offline speech pack for your selected language before using name listening.")
                        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ->
                            finishListening("Microphone permission is required for name listening.")
                        SpeechRecognizer.ERROR_TOO_MANY_REQUESTS ->
                            finishListening("The device speech recognizer reached its request limit. Try again later.")
                        else -> finishListening("The on-device recognizer stopped. Start name listening again to retry.")
                    }
                }

                override fun onPartialResults(partialResults: Bundle?) = Unit
                override fun onEvent(eventType: Int, params: Bundle?) = Unit
            })
            timeout = Runnable { if (current()) again() }
                .also { main.postDelayed(it, UTTERANCE_TIME_MS) }
            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
                putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            }
            service.startListening(intent)
        } catch (_: RuntimeException) {
            if (current()) finishListening("The on-device recognizer is unavailable on this phone.")
        }
    }

    private fun finishListening(message: String) {
        stop()
        ended(message)
    }

    private fun releaseRecognizer() {
        timeout?.let { main.removeCallbacks(it) }
        timeout = null
        val service = recognizer
        recognizer = null
        if (service != null) {
            runCatching { service.cancel() }
            runCatching { service.destroy() }
        }
    }

    fun stop() {
        generation++
        notifications = null
        restart?.let { main.removeCallbacks(it) }
        deadline?.let { main.removeCallbacks(it) }
        clearAlert?.let { main.removeCallbacks(it) }
        restart = null
        deadline = null
        clearAlert = null
        releaseRecognizer()
        runtime.feedback.clear(SOURCE)
    }

    companion object {
        private const val SOURCE = "name-notification"
        private const val UTTERANCE_TIME_MS = 15_000L
        private const val TOTAL_TIME_MS = 5 * 60 * 1_000L
    }
}
