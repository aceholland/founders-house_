/*
 * Adapted from MediaPipe Android AudioClassifierHelper (Apache-2.0).
 * Copyright 2026 The MediaPipe Authors.
 * Changes: blocking rolling PCM windows, lifecycle cancellation, hazard filtering,
 * and explicit capture of personal sound features.
 */
package org.guideagent.modules.sound

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import org.guideagent.core.AgentRuntime
import org.guideagent.core.FeedbackEvent
import org.guideagent.core.Haptic
import org.guideagent.core.Priority
import java.util.concurrent.Executors

internal sealed interface SoundCaptureResult {
    data class Example(val feature: SoundFeature) : SoundCaptureResult
    data class Failure(val message: String) : SoundCaptureResult
}

class SoundModule(
    context: Context,
    private val runtime: AgentRuntime,
    private val status: (String) -> Unit,
    private val onSample: () -> Unit = {},
    private val ended: () -> Unit = {}
) {
    private val appContext = context.applicationContext
    private val audioManager = appContext.getSystemService(AudioManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val microphoneLock = Any()
    @Volatile private var generation = 0
    @Volatile private var microphone: AudioRecord? = null
    private var captureTimeout: Runnable? = null
    private var latestInput: Pair<Long, String>? = null

    /** Queried on demand by the home screen, never announced on each meter update. */
    fun inputStatus(): String {
        val last = latestInput ?: return "Waiting for microphone input."
        return if (SystemClock.elapsedRealtime() - last.first in 0L..3_000L) last.second
        else "Waiting for fresh microphone input."
    }

    fun start() = startSession(null)
    internal fun startWithWakeWord(phrase: NamePhrase) = startSession(null, phrase)

    /** Captures one example using the same classifier and microphone as monitoring. */
    internal fun captureExample(complete: (SoundCaptureResult) -> Unit) = startSession(complete)

    @SuppressLint("MissingPermission")
    private fun startSession(capture: ((SoundCaptureResult) -> Unit)?, phrase: NamePhrase? = null) {
        stop()
        val token = generation
        status("Loading offline sound model…")
        if (capture != null) {
            captureTimeout = Runnable {
                if (token == generation) {
                    status("Capture timed out. Stopping the microphone…")
                    stopAndWait {
                        capture(SoundCaptureResult.Failure("Example capture timed out. Try again."))
                    }
                }
            }.also { main.postDelayed(it, 20_000) }
        }
        worker.execute {
            var record: AudioRecord? = null
            var classifier: YamnetClassifier? = null
            var wake: SharedMicWakeWord? = null
            var example: SoundSample? = null
            var failed = false
            var modelFailed = false
            var microphoneBlocked = false
            try {
                if (token != generation) return@execute
                // Failure to read learned sounds must never prevent built-in hazard monitoring.
                val saved = if (capture == null) runCatching { LearnedSoundStore(appContext).load() }
                    .getOrNull() else emptyList()
                val customAlerts = CustomSoundAlerts(CustomSoundMatcher(saved.orEmpty()))
                var customAvailable = customAlerts.hasSounds
                classifier = YamnetClassifier(appContext)
                if (token != generation) return@execute
                val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT)
                check(min > 0) { "Microphone format unavailable" }
                record = AudioRecord(MediaRecorder.AudioSource.MIC, RATE, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT, maxOf(min, WINDOW * 4))
                check(record.state == AudioRecord.STATE_INITIALIZED) { "Microphone unavailable" }
                synchronized(microphoneLock) {
                    if (token != generation) return@execute
                    microphone = record
                    record.startRecording()
                    check(record.recordingState == AudioRecord.RECORDSTATE_RECORDING) { "Microphone unavailable" }
                }
                val listeningStatus = when {
                    saved == null -> "Listening for built-in sounds. Saved custom sounds are unavailable."
                    saved.isNotEmpty() -> "Listening for sirens, horns, shouting, alarms, doorbells, knocks and your saved sounds."
                    else -> "Listening for sirens, horns, shouting, alarms, doorbells and knocks"
                }
                post(token) {
                    status(if (capture != null) "Listening now. Make the sound within five seconds."
                        else "Microphone open. Checking the first sound sample…")
                }

                val block = ShortArray(HOP)
                if (phrase != null) wake = SharedMicWakeWord(appContext, phrase,
                    ready = { post(token) { status("Listening for environmental sounds and your English wake phrase.") } },
                    notifyMatch = { post(token) {
                        runtime.feedback.replace("sound-phrase", listOf(FeedbackEvent("name-heard", Priority.INFO,
                            "Your name or phrase was heard.", 0.2f, Haptic.TOUCH_ATTENTION)))
                        main.postDelayed({ if (token == generation) runtime.feedback.clear("sound-phrase") }, 2_500L)
                    } },
                    unavailable = { post(token) { status("Wake phrase unavailable. Environmental sound monitoring continues.") } })
                val samples = FloatArray(WINDOW)
                val alerts = SoundAlerts()
                val meter = SoundInputMeter()
                var filled = 0
                var capturedWindows = 0
                var nextSampleAt = 0L
                while (token == generation) {
                    var read = 0
                    while (read < block.size && token == generation) {
                        val count = record.read(block, read, block.size - read, AudioRecord.READ_BLOCKING)
                        if (count <= 0) error("Microphone read failed")
                        read += count
                    }
                    if (token != generation) break
                    if (isMicrophoneBlocked(record)) {
                        microphoneBlocked = true
                        failed = true
                        break
                    }
                    wake?.offer(block)
                    samples.copyInto(samples, 0, HOP, WINDOW)
                    for (i in block.indices) samples[WINDOW - HOP + i] = block[i] / 32768f
                    filled = (filled + HOP).coerceAtMost(WINDOW)
                    if (filled < WINDOW) continue
                    val scores = classifier.scores(samples)
                    val now = SystemClock.elapsedRealtime()
                    val sample = when {
                        capture != null -> SoundFeature.fromWindow(scores, samples)
                        customAvailable -> try {
                            SoundFeature.fromWindow(scores, samples)
                        } catch (_: RuntimeException) {
                            customAvailable = false
                            post(token) { status("Listening for built-in sounds. Custom matching is unavailable.") }
                            null
                        }
                        else -> null
                    }
                    if (capture != null) {
                        if (sample != null && sample.strength > (example?.strength ?: 0f)) example = sample
                        capturedWindows++
                        if (capturedWindows >= CAPTURE_WINDOWS) break
                    } else {
                        val input = meter.describe(samples, now)
                        post(token) {
                            val deliveredAt = SystemClock.elapsedRealtime()
                            if (deliveredAt - now !in 0L..2_000L) return@post
                            latestInput = now to input
                            val builtIn = alerts.classify(scores, runtime.profile.sensitivity, now)
                            val custom = customAlerts.classify(sample?.feature, now)
                            runtime.feedback.replace("sound", builtIn + custom)
                            if (deliveredAt >= nextSampleAt) {
                                if (nextSampleAt == 0L && phrase == null) status(listeningStatus)
                                nextSampleAt = deliveredAt + 1_000L
                                onSample()
                            }
                        }
                    }
                }
            } catch (_: Exception) {
                modelFailed = classifier == null
                failed = true
            } catch (_: LinkageError) {
                modelFailed = true
                failed = true
            } finally {
                wake?.close()
                synchronized(microphoneLock) {
                    runCatching { record?.stop() }
                    microphone = null
                }
                runCatching { record?.release() }
                runCatching { classifier?.close() }
            }
            if (capture != null) {
                val outcome = when {
                    modelFailed -> SoundCaptureResult.Failure(MODEL_ERROR)
                    microphoneBlocked -> SoundCaptureResult.Failure("Microphone blocked. Turn on microphone access or close the other recording app, then try again.")
                    failed -> SoundCaptureResult.Failure("Sound capture unavailable. Check microphone access and try again.")
                    example == null -> SoundCaptureResult.Failure("No distinct sound was captured. Move closer to the sound and try again.")
                    else -> SoundCaptureResult.Example(example.feature)
                }
                post(token) {
                    clearCaptureTimeout()
                    capture(outcome)
                }
            } else if (failed) {
                post(token) {
                    val message = when {
                        modelFailed -> MODEL_ERROR
                        microphoneBlocked -> "Microphone blocked. Turn on microphone access in Android or close the other recording app, then start Sound again."
                        else -> "Sound unavailable. Check microphone access and restart the mode."
                    }
                    status(message)
                    runtime.feedback.clear("sound-phrase")
                    runtime.feedback.replace("sound", listOf(FeedbackEvent("sound-unavailable", Priority.WARNING,
                        message,
                        1f, Haptic.NEAR)))
                    ended()
                }
            }
        }
    }

    private fun isMicrophoneBlocked(record: AudioRecord): Boolean {
        if (audioManager?.isMicrophoneMute == true) return true
        return Build.VERSION.SDK_INT >= 29 &&
            runCatching { record.activeRecordingConfiguration?.isClientSilenced }.getOrNull() == true
    }

    private fun post(token: Int, action: () -> Unit) {
        main.post { if (token == generation) action() }
    }

    fun stop() {
        latestInput = null
        clearCaptureTimeout()
        synchronized(microphoneLock) {
            generation++
            runCatching { microphone?.stop() }
        }
        runtime.feedback.clear("sound")
        runtime.feedback.clear("sound-phrase")
    }

    private fun clearCaptureTimeout() {
        captureTimeout?.let { main.removeCallbacks(it) }
        captureTimeout = null
    }

    /** Completion runs on the main thread once the worker has released its microphone. */
    internal fun stopAndWait(stopped: () -> Unit) {
        stop()
        val token = generation
        worker.execute { post(token, stopped) }
    }

    fun close() {
        stop()
        worker.shutdown()
    }

    companion object {
        private const val MODEL_ERROR = "Offline sound model unavailable. Restart the app or reinstall Guide Agent."
        private const val RATE = 16_000
        private const val WINDOW = YamnetClassifier.SAMPLES
        private const val HOP = WINDOW / 2
        private const val CAPTURE_WINDOWS = 9
    }
}

