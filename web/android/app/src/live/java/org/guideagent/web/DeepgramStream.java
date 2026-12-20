package org.guideagent.web;

import java.net.URI;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.ByteString;
import org.json.JSONArray;
import org.json.JSONObject;

/** Optional in-memory bridge to the user's transcription relay. No provider key on device. */
final class DeepgramStream extends WebSocketListener implements AutoCloseable {
    private static final int MAX_PENDING = PlaybackVoice.RATE * 2 * 2; // at most 2 s
    private final ReelAudio.Listener listener;
    private final AtomicBoolean finished = new AtomicBoolean();
    private final WebSocket socket;
    private volatile boolean open;

    private static final class Client {
        static final OkHttpClient INSTANCE = new OkHttpClient.Builder()
                .followRedirects(false).followSslRedirects(false)
                .retryOnConnectionFailure(false)
                .connectTimeout(6, TimeUnit.SECONDS).writeTimeout(4, TimeUnit.SECONDS)
                .pingInterval(10, TimeUnit.SECONDS).build();
    }

    static boolean valid(String endpoint, String code) {
        if (endpoint == null || code == null || endpoint.length() > 512 ||
                !code.matches("[A-Za-z0-9_-]{32,128}")) return false;
        try {
            URI uri = URI.create(endpoint);
            return "wss".equals(uri.getScheme()) && uri.getHost() != null
                    && uri.getPort() != 0 && uri.getPort() <= 65535
                    && uri.getRawUserInfo() == null && uri.getRawQuery() == null
                    && uri.getRawFragment() == null && "/v1/riri/transcribe".equals(uri.getRawPath());
        } catch (IllegalArgumentException e) { return false; }
    }

    DeepgramStream(String endpoint, String code, ReelAudio.Listener listener) {
        if (!valid(endpoint, code)) throw new IllegalArgumentException("Invalid transcription settings");
        this.listener = listener;
        Request request = new Request.Builder().url(endpoint)
                .header("Authorization", "Bearer " + code).build();
        socket = Client.INSTANCE.newWebSocket(request, this);
    }

    void send(byte[] pcm) {
        if (finished.get()) return;
        if (socket.queueSize() + pcm.length > MAX_PENDING || !socket.send(ByteString.of(pcm))) {
            failed(socket);
        }
    }

    @Override public void onOpen(WebSocket ws, Response response) {
        open = true;
        if (finished.get()) { ws.cancel(); return; }
        listener.status("Transcription relay connected. Local dialogue detection is on.");
    }

    @Override public void onMessage(WebSocket ws, String payload) {
        if (finished.get()) return;
        if (payload.length() > 65536) { failed(ws); return; }
        try {
            JSONObject data = new JSONObject(payload);
            String type = data.optString("type");
            if ("SpeechStarted".equals(type)) {
                listener.voice(true);
            } else if ("Results".equals(type)) {
                JSONObject channel = data.optJSONObject("channel");
                JSONArray choices = channel == null ? null : channel.optJSONArray("alternatives");
                JSONObject best = choices == null ? null : choices.optJSONObject(0);
                if (best == null) return;
                String text = best.optString("transcript", "").trim();
                if (!text.isEmpty() && !finished.get()) {
                    // A transcript is caption text only. Never send it to a command handler.
                    listener.transcript(text.substring(0, Math.min(text.length(), 600)), data.optBoolean("is_final"));
                }
            } else if ("Error".equals(type)) {
                failed(ws);
            }
        } catch (org.json.JSONException e) {
            failed(ws);
        }
    }

    @Override public void onFailure(WebSocket ws, Throwable cause, Response response) { failed(ws); }
    @Override public void onClosing(WebSocket ws, int code, String reason) { failed(ws); }
    @Override public void onClosed(WebSocket ws, int code, String reason) { failed(ws); }

    private void failed(WebSocket ws) {
        if (!finished.compareAndSet(false, true)) return;
        ws.cancel();
        listener.status("Transcription unavailable. Local dialogue detection is still on.");
    }

    @Override public void close() {
        if (!finished.compareAndSet(false, true)) return;
        // Discard any queued audio on cancellation, including a pending TLS handshake.
        if (!open || socket.queueSize() > 0 || !socket.send("{\"type\":\"CloseStream\"}") ||
                !socket.close(1000, "Stopped")) socket.cancel();
    }
}
