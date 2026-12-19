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
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.google.mediapipe.tasks.audio.audioclassifier.AudioClassifier
import com.google.mediapipe.tasks.audio.core.RunningMode
import com.google.mediapipe.tasks.components.containers.AudioData
import com.google.mediapipe.tasks.core.BaseOptions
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
    private val ended: () -> Unit = {}
) {
    private val appContext = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val microphoneLock = Any()
    @Volatile private var generation = 0
    @Volatile private var microphone: AudioRecord? = null
    private var captureTimeout: Runnable? = null

    fun start() = startSession(null)

    /** Captures one example using the same classifier and microphone as monitoring. */
    internal fun captureExample(complete: (SoundCaptureResult) -> Unit) = startSession(complete)

    @SuppressLint("MissingPermission")
    private fun startSession(capture: ((SoundCaptureResult) -> Unit)?) {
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
            var classifier: AudioClassifier? = null
            var example: SoundSample? = null
            var failed = false
            try {
                if (token != generation) return@execute
                // Failure to read learned sounds must never prevent built-in hazard monitoring.
                val saved = if (capture == null) runCatching { LearnedSoundStore(appContext).load() }
                    .getOrNull() else emptyList()
                val customAlerts = CustomSoundAlerts(CustomSoundMatcher(saved.orEmpty()))
                var customAvailable = customAlerts.hasSounds
                classifier = AudioClassifier.createFromOptions(appContext,
                    AudioClassifier.AudioClassifierOptions.builder()
                        .setBaseOptions(BaseOptions.builder().setModelAssetPath("yamnet.tflite").build())
                        .setRunningMode(RunningMode.AUDIO_CLIPS)
                        .setMaxResults(521)
                        .build())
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
                post(token) {
                    status(when {
                        capture != null -> "Listening now. Make the sound within five seconds."
                        saved == null -> "Listening for built-in sounds. Saved custom sounds are unavailable."
                        saved.isNotEmpty() -> "Listening for sirens, horns, shouting, alarms, doorbells, knocks and your saved sounds."
                        else -> "Listening for sirens, horns, shouting, alarms, doorbells and knocks"
                    })
                }

                val block = ShortArray(HOP)
                val samples = FloatArray(WINDOW)
                val format = AudioData.AudioDataFormat.builder()
                    .setNumOfChannels(1).setSampleRate(RATE.toFloat()).build()
                val data = AudioData.create(format, WINDOW)
                val alerts = SoundAlerts()
                var filled = 0
                var capturedWindows = 0
                while (token == generation) {
                    var read = 0
                    while (read < block.size && token == generation) {
                        val count = record.read(block, read, block.size - read, AudioRecord.READ_BLOCKING)
                        if (count <= 0) error("Microphone read failed")
                        read += count
                    }
                    if (token != generation) break
                    samples.copyInto(samples, 0, HOP, WINDOW)
                    for (i in block.indices) samples[WINDOW - HOP + i] = block[i] / 32768f
                    filled = (filled + HOP).coerceAtMost(WINDOW)
                    if (filled < WINDOW) continue
                    data.load(samples)
                    val result = classifier.classify(data)
                    val scores = mutableMapOf<String, Float>()
                    result.classificationResults().forEach { classification ->
                        classification.classifications().forEach { head ->
                            head.categories().forEach { category ->
                                val label = category.categoryName()
                                scores[label] = maxOf(scores[label] ?: 0f, category.score())
                            }
                        }
                    }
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
                        post(token) {
                            val builtIn = alerts.classify(scores, runtime.profile.sensitivity, now)
                            val custom = customAlerts.classify(sample?.feature, now)
                            runtime.feedback.replace("sound", builtIn + custom)
                        }
                    }
                }
            } catch (_: RuntimeException) {
                failed = true
            } finally {
                synchronized(microphoneLock) {
                    runCatching { record?.stop() }
                    microphone = null
                }
                runCatching { record?.release() }
                runCatching { classifier?.close() }
            }
            if (capture != null) {
                val outcome = when {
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
                    status("Sound unavailable. Check microphone access and restart the mode.")
                    runtime.feedback.replace("sound", listOf(FeedbackEvent("sound-unavailable", Priority.WARNING,
                        "Sound monitoring unavailable.", 1f, Haptic.NEAR)))
                    ended()
                }
            }
        }
    }

    private fun post(token: Int, action: () -> Unit) {
        main.post { if (token == generation) action() }
    }

    fun stop() {
        clearCaptureTimeout()
        synchronized(microphoneLock) {
            generation++
            runCatching { microphone?.stop() }
        }
        runtime.feedback.clear("sound")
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
        private const val RATE = 16_000
        private const val WINDOW = 15_600
        private const val HOP = WINDOW / 2
        private const val CAPTURE_WINDOWS = 9
    }
}

