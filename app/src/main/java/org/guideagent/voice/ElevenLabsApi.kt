package org.guideagent.voice

import okhttp3.Call
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.guideagent.BuildConfig
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.TimeUnit

internal class ElevenLabsApi {
    private val client = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(10, TimeUnit.SECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .build()

    fun speech(text: String, language: String?): Call {
        val url = BACKEND.newBuilder()
            .addPathSegments("v1/voice/speech")
            .build()
        val json = JSONObject().put("text", text)
        language?.let { json.put("language", Locale.forLanguageTag(it).language) }
        val request = Request.Builder().url(url)
            .post(json.toString().toRequestBody(JSON))
            .build()
        return client.newCall(request)
    }

    fun scribeToken(): Call {
        val url = BACKEND.newBuilder().addPathSegments("v1/voice/scribe-token").build()
        return client.newCall(Request.Builder().url(url).post("".toRequestBody(JSON)).build())
    }

    fun transcribe(token: String, language: String?, listener: WebSocketListener,
                   manualCommit: Boolean = false): WebSocket {
        val url = ELEVENLABS.newBuilder()
            .addPathSegments("v1/speech-to-text/realtime")
            .addQueryParameter("token", token)
            .addQueryParameter("model_id", "scribe_v2_realtime")
            .addQueryParameter("audio_format", "pcm_16000")
            .addQueryParameter("commit_strategy", if (manualCommit) "manual" else "vad")
            .apply { if (!manualCommit) addQueryParameter("vad_silence_threshold_secs", "0.8") }
            .apply { language?.let { addQueryParameter("language_code", Locale.forLanguageTag(it).language) } }
            .build()
        return client.newWebSocket(Request.Builder().url(url).build(), listener)
    }

    companion object {
        const val SAMPLE_RATE = 24_000
        private val BACKEND = BuildConfig.VOICE_BACKEND_URL.toHttpUrl()
        private val ELEVENLABS = "https://api.elevenlabs.io/".toHttpUrl()
        private val JSON = "application/json; charset=utf-8".toMediaType()

        fun errorMessage(code: Int?) = when (code) {
            401, 403 -> "Voice service authorization failed. Please try again."
            402, 429 -> "ElevenLabs quota or rate limit reached."
            else -> "Voice service is unavailable. Check your connection and try again."
        }
    }
}
