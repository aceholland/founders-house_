/*
 * Based on the public Vosk Android Recognizer API and Android demo (Apache-2.0).
 * Changes: foreground bounded challenge capture, in-memory PCM, speaker and transcript quality checks.
 */
package org.guideagent.modules.extended

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import org.vosk.LibVosk
import org.vosk.LogLevel
import org.vosk.Model
import org.vosk.Recognizer
import org.vosk.SpeakerModel

internal sealed interface VoiceCaptureOutcome {
    data class Spoken(val transcript: String, val sample: SpeakerSample) : VoiceCaptureOutcome
    data class Unclear(val message: String) : VoiceCaptureOutcome
    data class Unavailable(val message: String) : VoiceCaptureOutcome
}

/** One user-started microphone session. The only exported audio-derived data is an x-vector and transcript. */
internal class OfflineSpeakerCapture(context: Context) {
    private val appContext = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val microphoneLock = Any()
    @Volatile private var current: Attempt? = null
    private var worker: Thread? = null
    private var microphone: AudioRecord? = null

    private class Attempt(val ready: () -> Unit, val complete: (VoiceCaptureOutcome) -> Unit)

    val running: Boolean get() = current != null

    fun start(ready: () -> Unit, complete: (VoiceCaptureOutcome) -> Unit): Boolean {
        synchronized(microphoneLock) {
            if (current != null || worker?.isAlive == true) return false
            val attempt = Attempt(ready, complete)
            current = attempt
            worker = Thread({ runAttempt(attempt) }, "GuideVoiceWorkflow").apply { start() }
            return true
        }
    }

    fun cancel() {
        synchronized(microphoneLock) {
            current = null
            runCatching { microphone?.stop() }
        }
    }

    private fun active(attempt: Attempt) = current === attempt

    private fun runAttempt(attempt: Attempt) {
        var outcome: VoiceCaptureOutcome? = null
        try {
            if (!active(attempt)) return
            if (!VoiceModels.isSupported(appContext)) {
                outcome = VoiceCaptureOutcome.Unavailable(VoiceModels.UNSUPPORTED_MESSAGE)
            } else if (appContext.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                outcome = VoiceCaptureOutcome.Unavailable("Microphone permission is required.")
            } else {
                val (speechPath, speakerPath) = VoiceModels.paths(appContext) { active(attempt) }
                if (!active(attempt)) return
                LibVosk.setLogLevel(LogLevel.WARNINGS)
                Model(speechPath.absolutePath).use { speechModel ->
                    if (!active(attempt)) return
                    SpeakerModel(speakerPath.absolutePath).use { speakerModel ->
                        if (!active(attempt)) return
                        val grammar = JSONArray(VoiceWorkflowCommands.recognitionGrammar).toString()
                        Recognizer(speechModel, SAMPLE_RATE.toFloat(), grammar).use { recognizer ->
                            recognizer.setSpeakerModel(speakerModel)
                            recognizer.setWords(true)
                            recognizer.setEndpointerMode(Recognizer.EndpointerMode.LONG)
                            outcome = listen(attempt, recognizer)
                        }
                    }
                }
            }
        } catch (_: Exception) {
            erase(outcome)
            outcome = VoiceCaptureOutcome.Unavailable("Offline voice capture could not start or finish. Check microphone access and try again.")
        } catch (_: LinkageError) {
            erase(outcome)
            outcome = VoiceCaptureOutcome.Unavailable("Offline voice recognition is unavailable on this device.")
        } finally {
            synchronized(microphoneLock) { worker = null }
        }
        val result = outcome ?: return
        main.post {
            if (active(attempt)) {
                current = null
                attempt.complete(result)
            } else erase(result)
        }
    }

    @SuppressLint("MissingPermission")
    private fun listen(attempt: Attempt, recognizer: Recognizer): VoiceCaptureOutcome? {
        val minimum = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT)
        check(minimum > 0) { "Voice microphone format unavailable" }
        val audio = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
            maxOf(minimum, BLOCK_SAMPLES * 4))
        val block = ShortArray(BLOCK_SAMPLES)
        try {
            check(audio.state == AudioRecord.STATE_INITIALIZED)
            synchronized(microphoneLock) {
                if (!active(attempt)) return null
                microphone = audio
                audio.startRecording()
                check(audio.recordingState == AudioRecord.RECORDSTATE_RECORDING)
            }
            main.post { if (active(attempt)) attempt.ready() }
            val deadline = SystemClock.elapsedRealtime() + 18_000L
            var totalSamples = 0
            while (active(attempt) && SystemClock.elapsedRealtime() < deadline && totalSamples < SAMPLE_RATE * 18) {
                val count = audio.read(block, 0, block.size, AudioRecord.READ_BLOCKING)
                if (!active(attempt)) return null
                check(count > 0) { "Voice microphone stopped" }
                totalSamples += count
                val ended = try { recognizer.acceptWaveForm(block, count) } finally { block.fill(0) }
                if (ended) return parse(recognizer.result)
            }
            return if (active(attempt)) parse(recognizer.finalResult) else null
        } finally {
            block.fill(0)
            synchronized(microphoneLock) {
                runCatching { audio.stop() }
                if (microphone === audio) microphone = null
            }
            runCatching { audio.release() }
        }
    }

    private fun parse(json: String): VoiceCaptureOutcome {
        val result = JSONObject(json)
        val text = result.optString("text").trim()
        if (text.isBlank() || text.length > 500) return unclear()
        val words = result.optJSONArray("result") ?: return unclear()
        if (words.length() == 0 || words.length() != text.split(Regex("\\s+")).size) return unclear()
        val confidences = List(words.length()) { index ->
            words.getJSONObject(index).optDouble("conf", Double.NaN)
        }
        if (confidences.any { !it.isFinite() || it !in 0.50..1.0 } || confidences.average() < 0.75) {
            return unclear()
        }
        val vector = result.optJSONArray("spk")
        val frames = result.optInt("spk_frames", 0)
        if (vector == null || vector.length() != VoiceSpeakerMatcher.DIMENSIONS ||
            frames < VoiceSpeakerMatcher.MIN_VOICED_FRAMES) {
            return VoiceCaptureOutcome.Unclear("More clear speech is needed. Read the complete phrase steadily.")
        }
        val sample = SpeakerSample(FloatArray(vector.length()) { vector.optDouble(it, Double.NaN).toFloat() }, frames)
        if (!VoiceSpeakerMatcher.isUsable(sample)) {
            sample.erase()
            return unclear()
        }
        return VoiceCaptureOutcome.Spoken(text, sample)
    }

    private fun unclear() = VoiceCaptureOutcome.Unclear("The phrase was unclear. Try a fresh challenge in a quiet place.")

    private fun erase(outcome: VoiceCaptureOutcome?) {
        (outcome as? VoiceCaptureOutcome.Spoken)?.sample?.erase()
    }

    companion object {
        private const val SAMPLE_RATE = 16_000
        private const val BLOCK_SAMPLES = 3_200
    }
}
