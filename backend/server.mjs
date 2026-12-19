import { createServer } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";

const ELEVENLABS = "https://api.elevenlabs.io";
const VOICE_ID = "JBFqnCBsd6RMkjVDRZzb";

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readSpeechRequest(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 16_384) throw new HttpError(413, "Request too large.");
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Invalid JSON.");
  }
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const language = body?.language ?? null;
  if (!text || text.length > 1000 ||
      (language !== null && (typeof language !== "string" || !/^[a-z]{2,3}$/.test(language)))) {
    throw new HttpError(400, "Provide text of 1-1000 characters and an optional language code.");
  }
  return { text, language };
}

function providerError(status) {
  if (status === 401 || status === 403) return new HttpError(502, "Voice service authentication or permissions failed.");
  if (status === 402 || status === 429) return new HttpError(429, "Voice service quota reached.");
  return new HttpError(502, "Voice service is temporarily unavailable.");
}

/** The shared ElevenLabs credential stays on the server. The app receives audio or a short-lived token. */
export function createVoiceServer({ apiKey, fetchProvider = fetch } = {}) {
  const key = apiKey?.trim();
  return createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    const path = request.url;
    if (request.method === "GET" && path === "/health") {
      return json(response, key ? 200 : 503, { service: "guide-agent-voice", configured: Boolean(key) });
    }
    const speech = request.method === "POST" && path === "/v1/voice/speech";
    const token = request.method === "POST" && path === "/v1/voice/scribe-token";
    if (!speech && !token) return json(response, 404, { error: "Route not found." });
    if (!key) return json(response, 503, { error: "Voice service is not configured." });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45_000);
    response.on("close", () => {
      if (!response.writableEnded) controller.abort();
    });
    try {
      const input = speech ? await readSpeechRequest(request) : null;
      const endpoint = speech
        ? `${ELEVENLABS}/v1/text-to-speech/${VOICE_ID}/stream?output_format=pcm_24000`
        : `${ELEVENLABS}/v1/single-use-token/realtime_scribe`;
      const upstream = await fetchProvider(endpoint, {
        method: "POST",
        headers: {
          "xi-api-key": key,
          ...(speech ? { "Content-Type": "application/json" } : {}),
        },
        body: speech ? JSON.stringify({
          text: input.text,
          model_id: "eleven_flash_v2_5",
          ...(input.language ? { language_code: input.language } : {}),
        }) : undefined,
        redirect: "error",
        signal: controller.signal,
      });
      if (!upstream.ok) {
        await upstream.body?.cancel();
        throw providerError(upstream.status);
      }
      if (speech) {
        if (!upstream.body) throw new HttpError(502, "Voice service returned no audio.");
        response.writeHead(200, { "Content-Type": "application/octet-stream" });
        await pipeline(Readable.fromWeb(upstream.body), response);
      } else {
        const result = await upstream.json();
        if (typeof result.token !== "string" || !result.token) {
          throw new HttpError(502, "Voice service returned no session token.");
        }
        json(response, 200, { token: result.token });
      }
    } catch (error) {
      if (response.destroyed) return;
      if (response.headersSent) return response.destroy();
      const status = error instanceof HttpError ? error.status : 502;
      const message = error instanceof HttpError ? error.message : "Voice service is temporarily unavailable.";
      json(response, status, { error: message });
    } finally {
      clearTimeout(timeout);
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 8787);
  const server = createVoiceServer({ apiKey: process.env.ELEVENLABS_API_KEY });
  server.listen(port, "127.0.0.1", () => {
    console.log(`Guide Agent voice backend listening on http://127.0.0.1:${port}`);
    console.log(process.env.ELEVENLABS_API_KEY?.trim() ? "ElevenLabs key configured." : "Add the key in backend/.env and restart.");
  });
}
