package org.guideagent.voice

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import okhttp3.Call
import org.guideagent.core.FeedbackEvent
import org.guideagent.core.FeedbackOutput
import org.guideagent.core.Profile
import org.guideagent.core.localizeAlert
import java.io.IOException
import java.util.concurrent.Executors

/** Streams generated speech directly to the speaker. New feedback immediately cancels older audio. */
internal class ElevenLabsSpeechOutput(
    private val api: ElevenLabsApi,
    private val profile: () -> Profile,
    private val status: (String) -> Unit
) : FeedbackOutput {
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val lock = Any()
    @Volatile private var generation = 0
    private var activeCall: Call? = null
    private var activeTrack: AudioTrack? = null
    private data class Request(
        val key: String,
        val onUnavailable: ((String) -> Unit)?,
        val onSpoken: (() -> Unit)?
    )

    private var pending: Request? = null

    override fun show(event: FeedbackEvent, interrupt: Boolean) {
        enqueue(event, profile().language)
    }

    fun announceAssistant(event: FeedbackEvent, language: String?, onUnavailable: ((String) -> Unit)?) {
        enqueue(event, language, onUnavailable)
    }

    /** User-requested reading, communication and prompts remain available with automatic speech off. */
    fun speakExplicit(
        event: FeedbackEvent,
        language: String?,
        onUnavailable: ((String) -> Unit)?,
        onSpoken: (() -> Unit)?
    ) {
        enqueue(event, language, onUnavailable, onSpoken, explicit = true)
    }

    private fun enqueue(
        event: FeedbackEvent,
        language: String?,
        onUnavailable: ((String) -> Unit)? = null,
        onSpoken: (() -> Unit)? = null,
        explicit: Boolean = false
    ) {
        clear()
        val settings = profile()
        if (!settings.speech && !explicit) return
        pending = Request(event.key, onUnavailable, onSpoken)
        val token = generation
        val text = localizeAlert(event, language ?: settings.language)
        worker.execute {
            val chunks = speechChunks(text)
            if (chunks.isEmpty()) {
                finish(token, "There is no text to speak.")
                return@execute
            }
            for (chunk in chunks) {
                if (!speak(token, chunk, language)) return@execute
            }
            finish(token, null)
        }
    }

    private fun finish(token: Int, error: String?) {
        main.post {
            if (token != generation) return@post
            val request = pending ?: return@post
            pending = null
            if (error == null) request.onSpoken?.invoke()
            else {
                status(error)
                request.onUnavailable?.invoke(error)
            }
        }
    }

    private fun speak(token: Int, text: String, language: String?): Boolean {
        if (token != generation) return false
        val call = api.speech(text, language)
        synchronized(lock) {
            if (token != generation) return false
            activeCall = call
        }
        var track: AudioTrack? = null
        try {
            call.execute().use { response ->
                if (!response.isSuccessful) {
                    finish(token, ElevenLabsApi.errorMessage(response.code))
                    return false
                }
                val body = response.body ?: throw IOException("Missing audio")
                val sampleRate = ElevenLabsApi.SAMPLE_RATE
                val minBuffer = AudioTrack.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_OUT_MONO,
                    AudioFormat.ENCODING_PCM_16BIT)
                check(minBuffer > 0)
                val output = AudioTrack.Builder()
                    .setAudioAttributes(AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ASSISTANCE_ACCESSIBILITY)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                    .setAudioFormat(AudioFormat.Builder().setSampleRate(sampleRate)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                    .setBufferSizeInBytes(minBuffer * 2)
                    .setTransferMode(AudioTrack.MODE_STREAM)
                    .build()
                track = output
                synchronized(lock) {
                    if (token != generation) return false
                    check(output.state == AudioTrack.STATE_INITIALIZED)
                    activeTrack = output
                    output.play()
                }
                report(token, "ElevenLabs voice connected.")
                val input = body.byteStream()
                val buffer = ByteArray(4096)
                var carry = 0
                var written = 0L
                while (token == generation) {
                    val count = input.read(buffer, carry, buffer.size - carry)
                    if (count < 0) break
                    if (count == 0) continue
                    val total = count + carry
                    val aligned = total - total % 2
                    var offset = 0
                    while (offset < aligned && token == generation) {
                        val sent = output.write(buffer, offset, aligned - offset, AudioTrack.WRITE_BLOCKING)
                        if (sent <= 0) throw IOException("Audio output stopped")
                        offset += sent
                        written += sent
                    }
                    carry = total % 2
                    if (carry != 0) buffer[0] = buffer[aligned]
                }
                if (token != generation) return false
                if (written == 0L || carry != 0) throw IOException("Incomplete audio")
                // Streaming writes can return before the final buffered PCM has been played.
                val deadline = SystemClock.elapsedRealtime() + 2000
                while (token == generation &&
                    output.playbackHeadPosition.toLong().and(0xffffffffL) < written / 2) {
                    if (SystemClock.elapsedRealtime() >= deadline) throw IOException("Playback timed out")
                    Thread.sleep(15)
                }
            }
            return token == generation
        } catch (_: Exception) {
            finish(token, ElevenLabsApi.errorMessage(null))
            return false
        } finally {
            synchronized(lock) {
                if (activeCall === call) activeCall = null
                if (activeTrack === track) activeTrack = null
                track?.let {
                    runCatching { it.stop() }
                    runCatching { it.release() }
                }
            }
        }
    }

    override fun clear() {
        val interrupted = pending
        pending = null
        synchronized(lock) {
            generation++
            activeCall?.cancel()
            activeTrack?.let {
                runCatching { it.pause() }
                runCatching { it.flush() }
            }
        }
        if (interrupted?.onSpoken != null) {
            main.post { interrupted.onUnavailable?.invoke("The spoken prompt was interrupted.") }
        }
    }

    fun cancelAssistantSpeech() {
        if (pending?.key?.startsWith("assistant:") == true) clear()
    }

    private fun report(token: Int, message: String) {
        main.post { if (token == generation) status(message) }
    }
}
