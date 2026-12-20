# Optional Deepgram playback transcription

Riri can send eligible Android media playback audio to a relay you operate. The relay streams it to Deepgram and returns live captions and speech timing. The phone performs scene analysis. The relay never needs video, screenshots, a microphone feed or the speaker's identity.

The relay is separate from the ElevenLabs service. Enabling one service does not configure the other. Leave the Deepgram option off for local use.

## Set up one trusted device

1. Install Node.js 22.19 or newer in the 22.x series, or Node.js 24.6 or newer. From `backend/`, run `npm ci --ignore-scripts` and `npm test`. The tests use loopback servers and synthetic data. No provider credentials are needed.
2. Create a private `backend/.env`, or add the settings below to your existing file. Preserve any existing settings. On the operator’s machine, generate a private access code with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. Keep this code separate from the provider key.
3. Set `DEEPGRAM_API_KEY` to a dedicated Deepgram key allowed to transcribe. Set `RIRI_TRANSCRIBE_CODE` to the generated code. Never put either value in Git, a URL, logs or the APK. Only the relay needs the provider key.
4. Start `npm run start:transcribe`. It binds to `127.0.0.1:8788` by default. You may change the local port via `RIRI_TRANSCRIBE_PORT`.
5. Terminate TLS at a trusted reverse proxy on the same host. Expose only the exact path `/v1/riri/transcribe` over WSS. Preserve the Authorization header and WebSocket upgrade. Disable logging of authorization values, request bodies and audio. Keep ports 8787 and 8788 private.
6. Configure the Android feature with the WSS endpoint and the relay access code. Turn on cloud transcription only for media you have permission to send. To revoke access, change the code and restart the relay.

Example Caddy configuration for a host you control, replacing the example domain and matching the configured local port

```caddyfile
captions.example.org {
    handle /v1/riri/transcribe {
        reverse_proxy 127.0.0.1:8788
    }
    handle {
        respond 404
    }
}
```

Use a certificate trusted by the phone. The phone connects to `wss://captions.example.org/v1/riri/transcribe`. A laptop's loopback address is not reachable from an Android phone. If the relay is unavailable, the client can still rely on local timing. Some media apps block playback capture.

## Data and limits

- This is a single-device relay. Any holder of the access code can spend the operator’s Deepgram quota. Use a private network or authenticated edge, apply connection limits there and monitor account usage. The relay permits one active stream and six starts per rolling minute.
- The Android client sends binary signed little-endian PCM16, mono, 16 kHz. A 20 ms frame is 640 bytes. Use the HTTP upgrade header `Authorization: Bearer <access code>`. Codes must use 32–128 ASCII letters, digits, underscores or hyphens.
- Audio leaves the device when cloud transcription is on. The relay buffers up to four seconds during connection, limits sustained input and stops after eight idle seconds or five minutes. It never writes audio or transcripts to disk. A disconnect stops the provider stream.
- The only accepted text control is `{"type":"CloseStream"}`. It asks the provider for final words and allows up to four seconds for a response. The relay forwards Deepgram `SpeechStarted` and `Results` events including interim and final markers. The Android client decides when to speak.
- The upstream request sets `mip_opt_out=true`. Check [Deepgram's live audio API](https://developers.deepgram.com/reference/speech-to-text/listen-streaming) for the model improvement opt-out and possible pricing impact. Review provider retention terms before using private material.

## Implementation references

The [Deepgram Next.js starter](https://github.com/deepgram-devs/nextjs-live-transcription/blob/6c882648ee02f063d652e383456674bcaa570f53/app/components/App.tsx) demonstrates Nova-3 interim results, final markers and event lifetimes. Riri adapts that flow for Android playback with a server-side WebSocket relay. No Next.js runtime is required. The relay requests [multilingual code switching](https://developers.deepgram.com/docs/multilingual-code-switching) with Hindi and English hints and a 100 ms endpoint. The hints express preferences and do not filter other languages or identify a particular speaker. See also the [CloseStream protocol](https://developers.deepgram.com/docs/close-stream).
