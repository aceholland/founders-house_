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
    private var pendingKey: String? = null

    override fun show(event: FeedbackEvent, interrupt: Boolean) {
        enqueue(event, explicit = false)
    }

    /** User-requested reading, communication and prompts remain available with automatic speech off. */
    fun speakExplicit(event: FeedbackEvent) {
        enqueue(event, explicit = true)
    }

    private fun enqueue(event: FeedbackEvent, explicit: Boolean) {
        clear()
        val settings = profile()
        if (!settings.speech && !explicit) return
        pendingKey = event.key
        val token = generation
        val text = localizeAlert(event, settings.language)
        // Tool results and assistant replies can include text in another language.
        val language = settings.language.takeUnless { explicit || event.key.startsWith("assistant:") }
        worker.execute {
            for (chunk in speechChunks(text)) {
                if (!speak(token, chunk, language)) break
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
                    report(token, ElevenLabsApi.errorMessage(response.code))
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
                if (written == 0L && token == generation) throw IOException("Empty audio")
                // Streaming writes can return before the final buffered PCM has been played.
                val deadline = SystemClock.elapsedRealtime() + 2000
                while (token == generation &&
                    output.playbackHeadPosition.toLong().and(0xffffffffL) < written / 2 &&
                    SystemClock.elapsedRealtime() < deadline) Thread.sleep(15)
            }
            return token == generation
        } catch (_: Exception) {
            report(token, ElevenLabsApi.errorMessage(null))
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
        pendingKey = null
        synchronized(lock) {
            generation++
            activeCall?.cancel()
            activeTrack?.let {
                runCatching { it.pause() }
                runCatching { it.flush() }
            }
        }
    }

    fun cancelAssistantSpeech() {
        if (pendingKey?.startsWith("assistant:") == true) clear()
    }

    private fun report(token: Int, message: String) {
        main.post { if (token == generation) status(message) }
    }
}
