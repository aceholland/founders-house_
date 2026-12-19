package org.guideagent.voice

import android.util.Base64
import okhttp3.Call
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/** Sends the exact PCM used by local speaker matching to Scribe, without opening another microphone. */
internal class ElevenLabsRecordedTranscription(private val api: ElevenLabsApi) {
    private val lock = Any()
    @Volatile private var cancelled = false
    private var tokenCall: Call? = null
    private var socket: WebSocket? = null

    fun transcribe(samples: ShortArray, count: Int, language: String): String {
        require(count in 1..samples.size)
        val call = api.scribeToken()
        synchronized(lock) {
            checkActive()
            tokenCall = call
        }
        val token = call.execute().use {
            if (!it.isSuccessful) throw IOException(ElevenLabsApi.errorMessage(it.code))
            JSONObject(it.body?.string().orEmpty()).optString("token")
        }
        if (token.isBlank()) throw IOException("Voice service did not return a session token.")

        val ready = CountDownLatch(1)
        val finished = CountDownLatch(1)
        val error = AtomicReference<String?>()
        val result = AtomicReference<String?>()
        val listener = object : WebSocketListener() {
            private fun fail(message: String) {
                error.compareAndSet(null, message)
                ready.countDown()
                finished.countDown()
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val message = runCatching { JSONObject(text) }.getOrNull() ?: return
                when (message.optString("message_type")) {
                    "session_started" -> ready.countDown()
                    "committed_transcript" -> {
                        val transcript = message.optString("text").trim()
                        if (transcript.isNotBlank()) {
                            result.compareAndSet(null, transcript)
                            finished.countDown()
                        }
                    }
                    "auth_error", "quota_exceeded", "rate_limited", "transcriber_error",
                    "input_error", "error", "commit_throttled", "unaccepted_terms",
                    "session_time_limit_exceeded", "resource_exhausted" ->
                        fail("ElevenLabs could not transcribe the voice challenge.")
                }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                fail(ElevenLabsApi.errorMessage(response?.code))
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
                if (result.get() == null) fail("Voice transcription ended early.")
            }
        }
        val connection = api.transcribe(token, language, listener, manualCommit = true)
        try {
            synchronized(lock) {
                checkActive()
                socket = connection
            }
            await(ready, 15_000, "Voice transcription timed out.")
            error.get()?.let { throw IOException(it) }
            // A short silence at the end makes the final word easier to segment.
            val total = count + SAMPLE_RATE / 2
            var offset = 0
            while (offset < total) {
                checkActive()
                val length = minOf(CHUNK_SAMPLES, total - offset)
                val bytes = ByteArray(length * 2)
                for (index in 0 until length) {
                    val sample = if (offset + index < count) samples[offset + index].toInt() else 0
                    bytes[index * 2] = sample.toByte()
                    bytes[index * 2 + 1] = (sample shr 8).toByte()
                }
                val message = try {
                    JSONObject().put("message_type", "input_audio_chunk")
                        .put("audio_base_64", Base64.encodeToString(bytes, Base64.NO_WRAP))
                        .put("sample_rate", SAMPLE_RATE)
                        .put("commit", offset + length == total)
                } finally {
                    bytes.fill(0)
                }
                if (connection.queueSize() > 128_000 || !connection.send(message.toString())) {
                    throw IOException("The voice service cannot keep up with the recording.")
                }
                offset += length
                if (offset < total) Thread.sleep(100)
            }
            await(finished, 20_000, "Voice transcription did not return a result.")
            return result.get() ?: throw IOException(error.get() ?: "Voice transcription failed.")
        } finally {
            connection.cancel()
            synchronized(lock) {
                if (socket === connection) socket = null
                tokenCall = null
            }
        }
    }

    fun cancel() {
        synchronized(lock) {
            cancelled = true
            tokenCall?.cancel()
            socket?.cancel()
        }
    }

    private fun checkActive() {
        if (cancelled) throw IOException("Voice transcription cancelled.")
    }

    private fun await(latch: CountDownLatch, timeoutMs: Long, message: String) {
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs)
        while (!latch.await(100, TimeUnit.MILLISECONDS)) {
            checkActive()
            if (System.nanoTime() >= deadline) throw IOException(message)
        }
        checkActive()
    }

    companion object {
        private const val SAMPLE_RATE = 16_000
        private const val CHUNK_SAMPLES = SAMPLE_RATE / 10
    }
}
