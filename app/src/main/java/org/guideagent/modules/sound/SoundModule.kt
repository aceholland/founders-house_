/*
 * Adapted from MediaPipe Android AudioClassifierHelper (Apache-2.0).
 * Copyright 2026 The MediaPipe Authors.
 * Changes: blocking rolling PCM windows, lifecycle cancellation and hazard filtering.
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

class SoundModule(
    context: Context,
    private val runtime: AgentRuntime,
    private val status: (String) -> Unit,
    private val ended: () -> Unit = {}
) {
    private val appContext = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    @Volatile private var generation = 0
    @Volatile private var microphone: AudioRecord? = null

    @SuppressLint("MissingPermission")
    fun start() {
        stop()
        val token = generation
        status("Loading offline sound model…")
        worker.execute {
            var record: AudioRecord? = null
            var classifier: AudioClassifier? = null
            try {
                if (token != generation) return@execute
                classifier = AudioClassifier.createFromOptions(appContext,
                    AudioClassifier.AudioClassifierOptions.builder()
                        .setBaseOptions(BaseOptions.builder().setModelAssetPath("yamnet.tflite").build())
                        .setRunningMode(RunningMode.AUDIO_CLIPS)
                        .setMaxResults(521)
                        .build())
                val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT)
                check(min > 0) { "Microphone format unavailable" }
                record = AudioRecord(MediaRecorder.AudioSource.MIC, RATE, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT, maxOf(min, WINDOW * 4))
                check(record.state == AudioRecord.STATE_INITIALIZED) { "Microphone unavailable" }
                microphone = record
                if (token != generation) return@execute
                record.startRecording()
                check(record.recordingState == AudioRecord.RECORDSTATE_RECORDING) { "Microphone unavailable" }
                post(token) { status("Listening for sirens, horns, alarms, doorbells and knocks") }

                val block = ShortArray(HOP)
                val samples = FloatArray(WINDOW)
                val format = AudioData.AudioDataFormat.builder()
                    .setNumOfChannels(1).setSampleRate(RATE.toFloat()).build()
                val data = AudioData.create(format, WINDOW)
                val alerts = SoundAlerts()
                var filled = 0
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
                    post(token) {
                        runtime.feedback.replace("sound",
                            alerts.classify(scores, runtime.profile.sensitivity, SystemClock.elapsedRealtime()))
                    }
                }
            } catch (error: RuntimeException) {
                post(token) {
                    status("Sound unavailable. Check microphone access and restart the mode.")
                    runtime.feedback.replace("sound", listOf(FeedbackEvent("sound-unavailable", Priority.WARNING,
                        "Sound monitoring unavailable.", 1f, Haptic.NEAR)))
                    ended()
                }
            } finally {
                runCatching { record?.stop() }
                record?.release()
                microphone = null
                classifier?.close()
            }
        }
    }

    private fun post(token: Int, action: () -> Unit) {
        main.post { if (token == generation) action() }
    }

    fun stop() {
        generation++
        runCatching { microphone?.stop() }
        runtime.feedback.clear("sound")
    }

    fun close() {
        stop()
        worker.shutdown()
    }

    companion object {
        private const val RATE = 16_000
        private const val WINDOW = 15_600
        private const val HOP = WINDOW / 2
    }
}

