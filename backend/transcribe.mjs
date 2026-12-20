import { timingSafeEqual } from "node:crypto";
import { createServer, STATUS_CODES } from "node:http";
import { pathToFileURL } from "node:url";
import { WebSocket, WebSocketServer } from "ws";

const PATH = "/v1/riri/transcribe";
const PCM_PER_SECOND = 16000 * 2;
const MAX_BACKLOG = 4 * PCM_PER_SECOND;
const END = JSON.stringify({ type: "CloseStream" });

// Follow Deepgram's Next.js live transcription starter for Nova-3, interim
// captions and final markers. The phone only sends playback PCM to this relay.
function listenUrl() {
  const url = new URL("wss://api.deepgram.com/v1/listen");
  url.search = new URLSearchParams({
    model: "nova-3", language: "multi", encoding: "linear16",
    sample_rate: "16000", channels: "1", interim_results: "true",
    vad_events: "true", endpointing: "100", punctuate: "true", mip_opt_out: "true",
  });
  url.searchParams.append("language_hint", "hi");
  url.searchParams.append("language_hint", "en");
  return url;
}

function reject(socket, status) {
  socket.end("HTTP/1.1 " + status + " " + STATUS_CODES[status] +
    "\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Length: 0\r\n\r\n");
}

function relay(phone, upstream, sessionMs, idleMs) {
  let done = false;
  let finishing = false;
  let idle;
  let pendingBytes = 0;
  const pending = [];
  const started = performance.now();
  let lastAudio = started;
  let budget = PCM_PER_SECOND * 2;
  let frameBudget = 150;
  const deadline = setTimeout(() => stop(1000), sessionMs);

  function stop(code) {
    if (done) return;
    done = true;
    clearTimeout(deadline);
    clearTimeout(idle);
    pending.length = 0;
    // Never forward provider errors, headers or close reasons.
    upstream.terminate();
    if (phone.readyState === WebSocket.OPEN) phone.close(code);
    if (phone.readyState === WebSocket.CLOSING) {
      const force = setTimeout(() => phone.terminate(), 2000);
      phone.once("close", () => clearTimeout(force));
    }
  }
  function armIdle(ms) {
    clearTimeout(idle);
    idle = setTimeout(() => stop(1000), ms);
  }
  armIdle(idleMs);
  phone.on("close", () => stop(1000));
  phone.on("error", () => stop(1008));
  upstream.on("error", () => stop(1011));
  upstream.on("close", code => stop(finishing && code === 1000 ? 1000 : 1011));

  function send(packet) {
    if (upstream.readyState !== WebSocket.OPEN ||
        upstream.bufferedAmount + packet.length > MAX_BACKLOG + END.length) return stop(1011);
    upstream.send(packet);
  }
  upstream.on("open", () => {
    if (done) return;
    for (const packet of pending) send(packet);
    pending.length = 0;
    if (finishing) send(END);
  });
  phone.on("message", (data, binary) => {
    if (done) return;
    if (finishing) return stop(1008);
    if (!binary) {
      let control;
      try { control = JSON.parse(data.toString()); } catch { return stop(1008); }
      if (control?.type !== "CloseStream" || Object.keys(control).length !== 1) return stop(1008);
      finishing = true;
      armIdle(4000);
      if (upstream.readyState === WebSocket.OPEN) send(END);
      return;
    }
    if (!data.length || data.length % 2) return stop(1008);
    // Two seconds of jitter allowance. Cap both tiny-packet floods and burst cost.
    const now = performance.now();
    const elapsed = (now - lastAudio) / 1000;
    lastAudio = now;
    frameBudget = Math.min(150, frameBudget + elapsed * 100) - 1;
    budget = Math.min(PCM_PER_SECOND * 2, budget + elapsed * PCM_PER_SECOND * 1.05) - data.length;
    if (budget < 0 || frameBudget < 0) return stop(1008);
    armIdle(idleMs);
    if (upstream.readyState === WebSocket.CONNECTING) {
      pendingBytes += data.length;
      if (pendingBytes > MAX_BACKLOG) return stop(1011);
      pending.push(data);
    } else send(data);
  });
  upstream.on("message", (data, binary) => {
    if (done || phone.readyState !== WebSocket.OPEN) return;
    if (binary || phone.bufferedAmount > MAX_BACKLOG) return stop(1011);
    const message = data.toString();
    let event;
    try { event = JSON.parse(message); } catch { return stop(1011); }
    if (event?.type === "Error") return stop(1011);
    if (event?.type === "SpeechStarted" || event?.type === "Results") phone.send(message);
  });
}

// A separate loopback service keeps the original Guide voice server private.
// The connect seam lets tests use a local provider with synthetic samples only.
export function createTranscriptionServer({
  apiKey, accessCode,
  connect = (url, options) => new WebSocket(url, options),
  sessionMs = 300_000, idleMs = 8000,
} = {}) {
  const key = apiKey?.trim();
  const code = accessCode?.trim();
  if (!key || !/^[\x21-\x7e]+$/.test(key) || !code ||
      !/^[A-Za-z0-9_-]{32,128}$/.test(code) || code === key) {
    throw new Error("Configure separate DEEPGRAM_API_KEY and RIRI_TRANSCRIBE_CODE in backend/.env.");
  }
  const expected = Buffer.from("Bearer " + code);
  const server = createServer({ headersTimeout: 8000, requestTimeout: 10000 }, (_, response) => {
    response.writeHead(404, { "Cache-Control": "no-store" }).end();
  });
  const clients = new WebSocketServer({ noServer: true, maxPayload: 16000, perMessageDeflate: false });
  const starts = [];
  server.on("upgrade", (request, socket, head) => {
    socket.on("error", () => socket.destroy());
    if (request.url !== PATH) return reject(socket, 404);
    const received = Buffer.from(request.headers.authorization || "");
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) return reject(socket, 401);
    const now = performance.now();
    while (starts.length && now - starts[0] >= 60_000) starts.shift();
    if (clients.clients.size || starts.length >= 6) return reject(socket, 429);
    clients.handleUpgrade(request, socket, head, phone => {
      starts.push(now);
      let upstream;
      try {
        upstream = connect(listenUrl(), {
          headers: { Authorization: "Token " + key },
          followRedirects: false, handshakeTimeout: 5000, perMessageDeflate: false,
          maxPayload: 128 * 1024,
        });
      } catch {
        phone.on("error", () => phone.terminate());
        phone.close(1011);
        return;
      }
      relay(phone, upstream, sessionMs, idleMs);
    });
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.RIRI_TRANSCRIBE_PORT || 8788);
  const server = createTranscriptionServer({
    apiKey: process.env.DEEPGRAM_API_KEY, accessCode: process.env.RIRI_TRANSCRIBE_CODE,
  });
  server.listen(port, "127.0.0.1", () => {
    console.log("Riri transcription relay listening on 127.0.0.1:" + port);
  });
}
