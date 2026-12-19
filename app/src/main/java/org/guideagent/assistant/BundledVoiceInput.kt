package org.guideagent.assistant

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
import org.guideagent.modules.extended.VoiceModels
import org.json.JSONObject
import org.vosk.Model
import org.vosk.Recognizer

/** One short English utterance. The worker owns the decoder and releases the mic before replying. */
internal class BundledVoiceInput(private val context: Context) {
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var cancelled = false
    private var microphone: AudioRecord? = null

    fun start(ready: () -> Unit, complete: (VoiceOutcome) -> Unit) {
        Thread({
            val result = try {
                val path = VoiceModels.speechPath(context) { !cancelled }
                Model(path.absolutePath).use { model ->
                    if (cancelled) return@Thread
                    Recognizer(model, RATE.toFloat()).use { decoder -> record(decoder, ready) }
                }
            } catch (_: Exception) {
                VoiceOutcome.Failure("Offline English recognition could not start. Check microphone access and available storage.")
            } catch (_: LinkageError) {
                VoiceOutcome.Failure("This device cannot load the offline recognizer. Type a request instead.")
            }
            main.post { if (!cancelled) complete(result) }
        }, "GuideEnglishRequest").start()
    }

    @Synchronized fun cancel() {
        cancelled = true
        runCatching { microphone?.stop() }
    }

    @SuppressLint("MissingPermission")
    private fun record(decoder: Recognizer, ready: () -> Unit): VoiceOutcome {
        val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        check(min > 0)
        val block = ShortArray(RATE / 5)
        val audio = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE,
            AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, block.size * 4))
        try {
            val manager = context.getSystemService(AudioManager::class.java)
            synchronized(this) {
                check(!cancelled && audio.state == AudioRecord.STATE_INITIALIZED)
                microphone = audio
                audio.startRecording()
                check(audio.recordingState == AudioRecord.RECORDSTATE_RECORDING)
            }
            main.post { if (!cancelled) ready() }
            val deadline = SystemClock.elapsedRealtime() + 15_000L
            while (!cancelled && SystemClock.elapsedRealtime() < deadline) {
                if (manager.isMicrophoneMute || (Build.VERSION.SDK_INT >= 29 &&
                        audio.activeRecordingConfiguration?.isClientSilenced == true)) {
                    return VoiceOutcome.Failure("Microphone blocked. Allow microphone access and try again.")
                }
                val count = audio.read(block, 0, block.size, AudioRecord.READ_NON_BLOCKING)
                check(count >= 0)
                if (count == 0) {
                    Thread.sleep(30)
                    continue
                }
                val ended = decoder.acceptWaveForm(block, count)
                block.fill(0)
                if (ended) transcript(decoder.result)?.let { return it }
            }
            return transcript(decoder.finalResult)
                ?: VoiceOutcome.Failure("I didn't hear a clear request. Speak again or type your message.")
        } finally {
            block.fill(0)
            synchronized(this) {
                microphone = null
                runCatching { audio.stop() }
                audio.release()
            }
        }
    }

    private fun transcript(json: String): VoiceOutcome.Transcript? {
        val text = JSONObject(json).optString("text").trim().take(240)
        return if (text.isBlank()) null else VoiceOutcome.Transcript(text)
    }

    private companion object { const val RATE = 16_000 }
}
