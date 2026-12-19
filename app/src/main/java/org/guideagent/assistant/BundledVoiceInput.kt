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

/** Single request or explicit foreground session. The worker owns the decoder and microphone. */
internal class BundledVoiceInput(private val context: Context) {
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var cancelled = false
    private var microphone: AudioRecord? = null

    fun start(ready: () -> Unit, complete: (VoiceOutcome) -> Unit,
              session: CommandSession? = null) {
        Thread({
            val result = try {
                val path = VoiceModels.speechPath(context) { !cancelled }
                Model(path.absolutePath).use { model ->
                    if (cancelled) return@Thread
                    Recognizer(model, RATE.toFloat()).use { decoder -> record(decoder, ready, session) }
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
    private fun record(decoder: Recognizer, ready: () -> Unit, session: CommandSession?): VoiceOutcome {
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
            var deadline = SystemClock.elapsedRealtime() + if (session == null) 15_000L else 90_000L
            var reset = false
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
                // Adapted from Vosk SpeechService.java, Copyright 2019 Alpha Cephei Inc.
                // Apache-2.0. Drain discarded blocks during output and reset between turns.
                if (session != null && !session.acceptingAudio()) {
                    block.fill(0)
                    reset = true
                    continue
                }
                if (reset) {
                    decoder.reset()
                    reset = false
                }
                val ended = decoder.acceptWaveForm(block, count)
                block.fill(0)
                if (ended) transcript(decoder.result)?.let { result ->
                    if (session == null) return result
                    session.busy = true
                    deadline = SystemClock.elapsedRealtime() + 90_000L
                    reset = true
                    main.post {
                        try {
                            if (!cancelled && !session.speaking()) session.command(result.text)
                        } finally { session.busy = false }
                    }
                }
            }
            if (session != null) return VoiceOutcome.Failure("Voice control paused after 90 seconds without a command.")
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

internal class CommandSession(val speaking: () -> Boolean, val command: (String) -> Unit,
                              private val now: () -> Long = SystemClock::elapsedRealtime) {
    @Volatile var busy = false
    private var quietAfter = 0L
    fun acceptingAudio(): Boolean {
        if (busy || speaking()) {
            quietAfter = now() + 450L
            return false
        }
        return now() >= quietAfter
    }
}
