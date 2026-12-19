package org.guideagent.voice

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import android.util.Base64
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.io.IOException

/** One explicit microphone session, reused for assistant requests and continuous live captions. */
internal class ElevenLabsVoiceInput(
    context: Context,
    private val api: ElevenLabsApi
) {
    private val appContext = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private var session: Session? = null
    private var utteranceTimeout: Runnable? = null
    val active: Boolean get() = session != null

    fun listenOnce(
        language: String?,
        status: (String) -> Unit,
        result: (String) -> Unit,
        failure: (String) -> Unit
    ) {
        if (active) return
        start(language, status,
            partial = { if (it.isNotBlank()) status(it.take(240)) },
            committed = { text ->
                cancel()
                result(text.take(240))
            },
            failure = failure)
        if (active) {
            utteranceTimeout = Runnable {
                cancel()
                failure("Voice request timed out. Please try again.")
            }.also { main.postDelayed(it, 25_000) }
        }
    }

    fun start(
        language: String?,
        status: (String) -> Unit,
        partial: (String) -> Unit,
        committed: (String) -> Unit,
        failure: (String) -> Unit
    ) {
        if (active) return
        if (appContext.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            failure("Microphone permission is required.")
            return
        }
        val next = Session(status, partial, committed, failure)
        session = next
        status("Connecting to the voice service…")
        try {
            next.connect(language)
            main.postDelayed(next.connectionTimeout, 15_000)
        } catch (_: RuntimeException) {
            next.fail("Could not start ElevenLabs transcription.")
        }
    }

    fun cancel() {
        utteranceTimeout?.let { main.removeCallbacks(it) }
        utteranceTimeout = null
        val previous = session
        session = null
        previous?.close()
    }

    private inner class Session(
        private val status: (String) -> Unit,
        private val partial: (String) -> Unit,
        private val committed: (String) -> Unit,
        private val failure: (String) -> Unit
    ) : WebSocketListener() {
        private var socket: WebSocket? = null
        private var tokenCall: Call? = null
        private val connectionLock = Any()
        @Volatile private var closed = false
        private val recorderLock = Any()
        private var recorder: AudioRecord? = null
        private var started = false
        val connectionTimeout = Runnable { fail("ElevenLabs connection timed out.") }

        fun connect(language: String?) {
            val call = api.scribeToken()
            synchronized(connectionLock) {
                if (closed) return
                tokenCall = call
            }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    fail(ElevenLabsApi.errorMessage(null))
                }

                override fun onResponse(call: Call, response: Response) {
                    try {
                        val token = response.use {
                            if (!it.isSuccessful) {
                                fail(ElevenLabsApi.errorMessage(it.code))
                                return
                            }
                            JSONObject(it.body?.string().orEmpty()).optString("token")
                        }
                        if (token.isBlank()) {
                            fail("Voice service did not start a transcription session.")
                            return
                        }
                        synchronized(connectionLock) {
                            if (closed) return
                            socket = api.transcribe(token, language, this@Session)
                        }
                    } catch (_: Exception) {
                        fail(ElevenLabsApi.errorMessage(null))
                    }
                }
            })
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            val message = try { JSONObject(text) } catch (_: Exception) { return }
            val type = message.optString("message_type")
            when (type) {
                "session_started" -> main.post {
                    if (session !== this || started) return@post
                    started = true
                    main.removeCallbacks(connectionTimeout)
                    status("Listening with ElevenLabs…")
                    Thread({ capture(webSocket) }, "GuideAgent-Scribe").start()
                }
                "partial_transcript" -> main.post {
                    if (session === this) partial(message.optString("text"))
                }
                "committed_transcript" -> main.post {
                    val transcript = message.optString("text").trim()
                    if (session === this && transcript.isNotEmpty()) committed(transcript)
                }
                "auth_error", "quota_exceeded", "rate_limited", "transcriber_error",
                "input_error", "error", "commit_throttled", "unaccepted_terms",
                "session_time_limit_exceeded", "resource_exhausted" -> fail(when (type) {
                    "auth_error" -> ElevenLabsApi.errorMessage(401)
                    "quota_exceeded", "rate_limited", "resource_exhausted" -> ElevenLabsApi.errorMessage(429)
                    else -> "ElevenLabs transcription stopped. Try again."
                })
            }
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            fail(ElevenLabsApi.errorMessage(response?.code))
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            fail("ElevenLabs transcription ended.")
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
            fail("ElevenLabs transcription ended.")
        }

        @SuppressLint("MissingPermission")
        private fun capture(webSocket: WebSocket) {
            var microphone: AudioRecord? = null
            try {
                val minimum = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT)
                check(minimum > 0)
                val record = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE,
                    AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
                    maxOf(minimum, CHUNK_BYTES * 2))
                microphone = record
                synchronized(recorderLock) {
                    if (closed) return
                    check(record.state == AudioRecord.STATE_INITIALIZED)
                    recorder = record
                    record.startRecording()
                    check(record.recordingState == AudioRecord.RECORDSTATE_RECORDING)
                }
                val buffer = ByteArray(CHUNK_BYTES)
                while (!closed) {
                    val count = record.read(buffer, 0, buffer.size, AudioRecord.READ_BLOCKING)
                    if (closed) break
                    if (count <= 0) error("Microphone stopped")
                    val chunk = JSONObject()
                        .put("message_type", "input_audio_chunk")
                        .put("audio_base_64", Base64.encodeToString(buffer, 0, count, Base64.NO_WRAP))
                        .put("sample_rate", RATE)
                        .put("commit", false)
                    if (webSocket.queueSize() > 128_000 || !webSocket.send(chunk.toString())) {
                        fail("ElevenLabs connection cannot keep up with the microphone.")
                        break
                    }
                }
            } catch (_: Exception) {
                if (!closed) fail("Could not continue microphone transcription.")
            } finally {
                synchronized(recorderLock) {
                    if (recorder === microphone) recorder = null
                    microphone?.let {
                        runCatching { it.stop() }
                        runCatching { it.release() }
                    }
                }
            }
        }

        fun fail(message: String) {
            main.post {
                if (session !== this) return@post
                cancel()
                failure(message)
            }
        }

        fun close() {
            closed = true
            main.removeCallbacks(connectionTimeout)
            synchronized(connectionLock) {
                tokenCall?.cancel()
                socket?.cancel()
            }
            synchronized(recorderLock) { runCatching { recorder?.stop() } }
        }
    }

    companion object {
        private const val RATE = 16_000
        private const val CHUNK_BYTES = RATE / 10 * 2
    }
}
