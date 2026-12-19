package org.guideagent.voice

import okhttp3.Call
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.WebSocket
import okhttp3.WebSocketListener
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

    fun speech(key: String, text: String, language: String): Call {
        val url = BASE.newBuilder()
            .addPathSegments("v1/text-to-speech")
            .addPathSegment(VOICE_ID)
            .addPathSegment("stream")
            .addQueryParameter("output_format", "pcm_24000")
            .build()
        val json = JSONObject()
            .put("text", text)
            .put("model_id", "eleven_flash_v2_5")
            .put("language_code", Locale.forLanguageTag(language).language)
        val request = Request.Builder().url(url)
            .header("xi-api-key", key)
            .post(json.toString().toRequestBody(JSON))
            .build()
        return client.newCall(request)
    }

    fun transcribe(key: String, language: String?, listener: WebSocketListener): WebSocket {
        val url = BASE.newBuilder()
            .addPathSegments("v1/speech-to-text/realtime")
            .addQueryParameter("model_id", "scribe_v2_realtime")
            .addQueryParameter("audio_format", "pcm_16000")
            .addQueryParameter("commit_strategy", "vad")
            .addQueryParameter("vad_silence_threshold_secs", "0.8")
            .apply { language?.let { addQueryParameter("language_code", Locale.forLanguageTag(it).language) } }
            .build()
        // This app uses the device owner's personal key. Never ship a shared account key in the APK.
        val request = Request.Builder().url(url).header("xi-api-key", key).build()
        return client.newWebSocket(request, listener)
    }

    companion object {
        const val SAMPLE_RATE = 24_000
        private const val VOICE_ID = "JBFqnCBsd6RMkjVDRZzb"
        private val BASE = "https://api.elevenlabs.io/".toHttpUrl()
        private val JSON = "application/json; charset=utf-8".toMediaType()

        fun errorMessage(code: Int?) = when (code) {
            401, 403 -> "ElevenLabs rejected the key or its permissions."
            402, 429 -> "ElevenLabs quota or rate limit reached."
            else -> "ElevenLabs is unavailable. Check your connection and try again."
        }
    }
}
