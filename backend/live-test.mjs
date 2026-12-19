import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { createVoiceServer } from "./server.mjs";

const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
if (!apiKey) {
  console.error("Add ELEVENLABS_API_KEY to backend/.env before running live tests.");
  process.exit(2);
}

function resample24kTo16k(pcm) {
  const sourceLength = Math.floor(pcm.length / 2);
  const output = Buffer.alloc(Math.floor(sourceLength * 2 / 3) * 2);
  for (let index = 0; index < output.length / 2; index++) {
    const position = index * 1.5;
    const left = Math.floor(position);
    const right = Math.min(left + 1, sourceLength - 1);
    const fraction = position - left;
    const sample = Math.round(pcm.readInt16LE(left * 2) * (1 - fraction) +
      pcm.readInt16LE(right * 2) * fraction);
    output.writeInt16LE(Math.max(-32768, Math.min(32767, sample)), index * 2);
  }
  return output;
}

async function transcribe(token, audio, language, manualCommit = false) {
  const url = new URL("wss://api.elevenlabs.io/v1/speech-to-text/realtime");
  for (const [key, value] of Object.entries({
    token, model_id: "scribe_v2_realtime", audio_format: "pcm_16000",
    language_code: language, commit_strategy: manualCommit ? "manual" : "vad",
    ...(manualCommit ? {} : { vad_silence_threshold_secs: "0.8" }),
  })) url.searchParams.set(key, value);
  const socket = new WebSocket(url);
  let timeout;
  try {
    return await new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error("Scribe did not return a committed transcript.")), 35_000);
      socket.addEventListener("error", () => reject(new Error("Scribe WebSocket connection failed.")));
      socket.addEventListener("close", () => reject(new Error("Scribe closed before returning a transcript.")));
      let sent = false;
      let partialCount = 0;
      socket.addEventListener("message", (event) => {
        const message = JSON.parse(event.data);
        if (message.message_type === "session_started" && !sent) {
          sent = true;
          void (async () => {
            const pcm = Buffer.concat([audio, Buffer.alloc(manualCommit ? 16_000 : 64_000)]);
            for (let offset = 0; offset < pcm.length; offset += 3200) {
              if (socket.readyState !== WebSocket.OPEN) return;
              const chunk = pcm.subarray(offset, Math.min(offset + 3200, pcm.length));
              socket.send(JSON.stringify({
                message_type: "input_audio_chunk",
                audio_base_64: chunk.toString("base64"),
                sample_rate: 16_000,
                commit: manualCommit && offset + chunk.length >= pcm.length,
              }));
              await delay(100);
            }
          })().catch(() => reject(new Error("Could not send the test audio to Scribe.")));
        } else if (message.message_type === "partial_transcript" && message.text?.trim()) {
          partialCount++;
        } else if (message.message_type === "committed_transcript" && message.text?.trim()) {
          resolve({ text: message.text, partialCount });
        } else if (["auth_error", "error", "input_error", "quota_exceeded", "rate_limited", "transcriber_error"].includes(message.message_type)) {
          reject(new Error("Scribe returned " + message.message_type + "."));
        }
      });
    });
  } finally {
    clearTimeout(timeout);
    if (socket.readyState === WebSocket.OPEN) socket.close();
  }
}

async function createToken(base) {
  const session = await fetch(base + "/v1/voice/scribe-token", { method: "POST" });
  assert.equal(session.status, 200, "Session-token request failed with HTTP " + session.status);
  const { token } = await session.json();
  assert.ok(typeof token === "string" && token.length > 0);
  return token;
}

const server = createVoiceServer({ apiKey });
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
try {
  const health = await fetch(base + "/health");
  assert.equal(health.status, 200);
  console.log("PASS: backend health and key configuration");

  const speech = await fetch(base + "/v1/voice/speech", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "Guide Agent voice test.", language: "en" }),
  });
  assert.equal(speech.status, 200, "ElevenLabs TTS request failed with HTTP " + speech.status);
  const audio = Buffer.from(await speech.arrayBuffer());
  assert.ok(audio.length > 2400 && audio.length % 2 === 0, "Expected nonempty 24 kHz PCM audio");
  console.log("PASS: English ElevenLabs speech generated (" + audio.length + " PCM bytes)");

  const hindi = await fetch(base + "/v1/voice/speech", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "नमस्ते, मैं आपका सहायक हूँ।", language: "hi" }),
  });
  assert.equal(hindi.status, 200, "Hindi TTS failed with HTTP " + hindi.status);
  const hindiAudio = Buffer.from(await hindi.arrayBuffer());
  assert.ok(hindiAudio.length > 2400 && hindiAudio.length % 2 === 0);
  console.log("PASS: Hindi ElevenLabs speech generated (" + hindiAudio.length + " PCM bytes)");

  const token = await createToken(base);
  console.log("PASS: backend returned a short-lived Scribe token");

  const result = await transcribe(token, resample24kTo16k(audio), "en");
  assert.match(result.text.toLowerCase(), /guide/);
  assert.match(result.text.toLowerCase(), /test/);
  assert.ok(result.partialCount > 0, "Expected live interim English captions");
  console.log("PASS: English Scribe (" + result.partialCount + " live updates): " + result.text);

  const hindiResult = await transcribe(await createToken(base), resample24kTo16k(hindiAudio), "hi");
  assert.match(hindiResult.text, /नमस्ते|नमस्कार/);
  assert.match(hindiResult.text, /सहायक/);
  assert.ok(hindiResult.partialCount > 0, "Expected live interim Hindi captions");
  console.log("PASS: Hindi Scribe (" + hindiResult.partialCount + " live updates): " + hindiResult.text);

  const challenge = "I am ready to use this phone. River, garden, orange, cloud, lemon. Read text.";
  const prompt = await fetch(base + "/v1/voice/speech", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: challenge }),
  });
  assert.equal(prompt.status, 200, "Explicit challenge speech failed");
  const challengeAudio = Buffer.from(await prompt.arrayBuffer());
  assert.ok(challengeAudio.length > 2400);
  const challengeResult = await transcribe(await createToken(base), resample24kTo16k(challengeAudio), "en", true);
  const normalize = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  assert.equal(normalize(challengeResult.text), normalize(challenge));
  console.log("PASS: explicit speech and complete manually committed challenge transcript: " + challengeResult.text);
} catch (error) {
  console.error("Live test failed: " + error.message);
  process.exitCode = 1;
} finally {
  server.close();
  server.closeAllConnections();
}
