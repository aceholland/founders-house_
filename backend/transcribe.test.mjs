import { strict as assert } from "node:assert";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { createTranscriptionServer } from "./transcribe.mjs";

const apiKey = "test-only-upstream";
const accessCode = "local-synthetic-test-code".padEnd(40, "0");
const bearer = "Bearer " + accessCode;
const endpoint = "/v1/riri/transcribe";

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "ws://127.0.0.1:" + server.address().port;
}

// The mock is strictly loopback, including when the credentials are absent.
async function fixture(t, overrides = {}) {
  const provider = createServer();
  const sockets = new WebSocketServer({ server: provider });
  const mock = await listen(provider);
  const calls = [];
  const relay = createTranscriptionServer({
    apiKey, accessCode, ...overrides,
    connect(url, options) {
      calls.push({ url, options });
      return new WebSocket(mock + url.pathname + url.search, options);
    },
  });
  const base = await listen(relay);
  const phones = [];
  const phone = (auth = bearer, path = endpoint) => {
    const ws = new WebSocket(base + path, { headers: auth ? { Authorization: auth } : {} });
    phones.push(ws);
    return ws;
  };
  t.after(() => {
    for (const ws of phones) ws.terminate();
    for (const ws of sockets.clients) ws.terminate();
    sockets.close();
    relay.close();
    provider.close();
  });
  return { calls, phone, sockets };
}

async function rejected(ws, status) {
  await assert.rejects(once(ws, "open"), new RegExp("Unexpected server response: " + status));
}

test("requires two distinct credentials and a long access code", () => {
  for (const opts of [{}, { apiKey }, { apiKey, accessCode: "short" }, { apiKey: accessCode, accessCode }]) {
    assert.throws(() => createTranscriptionServer(opts), /RIRI_TRANSCRIBE_CODE/);
  }
});

test("missing/wrong code, wrong path and query strings cannot open a provider connection", async t => {
  const { calls, phone } = await fixture(t);
  await rejected(phone(""), 401);
  await rejected(phone(bearer.slice(0, -1) + "X"), 401);
  await rejected(phone(bearer, "/"), 404);
  await rejected(phone(bearer, endpoint + "?lang=en"), 404);
  assert.equal(calls.length, 0);
});

test("buffers initial PCM, requests multilingual Nova-3 and relays only speech/results through finalization", async t => {
  const { calls, phone, sockets } = await fixture(t);
  const connected = once(sockets, "connection");
  const client = phone();
  const seen = [];
  client.on("message", (data, binary) => seen.push([data.toString(), binary]));
  const audio = Buffer.alloc(640, 16);
  await once(client, "open");
  client.send(audio);
  const [upstream, request] = await connected;
  assert.equal(request.headers.authorization, "Token " + apiKey);
  const { url, options } = calls[0];
  assert.equal(url.origin + url.pathname, "wss://api.deepgram.com/v1/listen");
  assert.equal(options.followRedirects, false);
  assert.deepEqual(url.searchParams.getAll("language_hint"), ["hi", "en"]);
  for (const [k, v] of Object.entries({
    language: "multi", model: "nova-3", vad_events: "true", interim_results: "true",
    encoding: "linear16", channels: "1", sample_rate: "16000", endpointing: "100", mip_opt_out: "true",
  })) assert.equal(url.searchParams.get(k), v);
  assert.ok(!url.href.includes(apiKey) && !url.href.includes(accessCode));
  const [packet, binary] = await once(upstream, "message");
  assert.ok(binary);
  assert.deepEqual(packet, audio);
  const start = JSON.stringify({ type: "SpeechStarted", timestamp: 0.1 });
  const interim = JSON.stringify({ type: "Results", is_final: false, channel: { alternatives: [{ transcript: "Hello" }] } });
  const final = JSON.stringify({ type: "Results", speech_final: true, is_final: true,
    channel: { alternatives: [{ transcript: "Hello नमस्ते" }] } });
  upstream.send(start);
  upstream.send(interim);
  const closing = once(upstream, "message");
  client.send('{"type": "CloseStream"}');
  const [end, endBinary] = await closing;
  assert.equal(endBinary, false);
  assert.equal(end.toString(), '{"type":"CloseStream"}');
  const closed = once(client, "close");
  upstream.send(final);
  upstream.send(JSON.stringify({ type: "Metadata", request_id: "private" }));
  upstream.close(1000);
  assert.equal((await closed)[0], 1000);
  assert.deepEqual(seen, [[start, false], [interim, false], [final, false]]);
});

test("one active session and immediate provider release when a phone disconnects", async t => {
  const { calls, phone, sockets } = await fixture(t);
  const connected = once(sockets, "connection");
  const client = phone();
  const [provider] = await connected;
  await rejected(phone(), 429);
  assert.equal(calls.length, 1);
  const closed = once(provider, "close");
  client.terminate();
  await closed;
});

test("discards provider diagnostics and closes the client on upstream failure", async t => {
  const { phone, sockets } = await fixture(t);
  const connected = once(sockets, "connection");
  const client = phone();
  const [provider] = await connected;
  const data = [];
  client.on("message", value => data.push(value));
  const closed = once(client, "close");
  provider.send(JSON.stringify({ type: "Error", description: "private" }));
  const [status, reason] = await closed;
  assert.equal(status, 1011);
  assert.equal(reason.length, 0);
  assert.deepEqual(data, []);
});

for (const [name, packet] of [
  ["odd PCM bytes", Buffer.alloc(3)], ["empty PCM", Buffer.alloc(0)],
  ["invalid control", "{}"], ["untrusted options", '{"type":"CloseStream","other":"field"}'],
]) {
  test("rejects " + name, async t => {
    const { phone } = await fixture(t);
    const client = phone();
    await once(client, "open");
    const closed = once(client, "close");
    client.send(packet);
    assert.equal((await closed)[0], 1008);
  });
}

test("bounded idle time disconnects a stalled client", async t => {
  const { phone } = await fixture(t, { idleMs: 100 });
  const client = phone();
  await once(client, "open");
  assert.equal((await once(client, "close"))[0], 1000);
});

test("hard deadline stops a session even with audio", async t => {
  const { phone } = await fixture(t, { sessionMs: 150 });
  const client = phone();
  await once(client, "open");
  const interval = setInterval(() => client.send(Buffer.alloc(640)), 20);
  t.after(() => clearInterval(interval));
  assert.equal((await once(client, "close"))[0], 1000);
});
