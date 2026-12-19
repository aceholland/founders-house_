import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createVoiceServer } from "./server.mjs";

async function withServer(options, check) {
  const server = createVoiceServer(options);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await check(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

const speech = (base, body) => fetch(base + "/v1/voice/speech", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
const token = (base) => fetch(base + "/v1/voice/scribe-token", { method: "POST" });
const testKey = "mock-elevenlabs-key";

test("unconfigured backend reports unavailable without calling the provider", async () => {
  await withServer({ fetchProvider: () => assert.fail("Unexpected provider call") }, async (base) => {
    assert.equal((await fetch(base + "/health")).status, 503);
    assert.equal((await speech(base, { text: "Hello" })).status, 503);
    assert.equal((await token(base)).status, 503);
  });
});

test("speech streams PCM and keeps the provider credential out of the response", async () => {
  const fetchProvider = async (url, request) => {
    assert.match(url, /\/text-to-speech\/[^/]+\/stream\?output_format=pcm_24000$/);
    assert.equal(request.headers["xi-api-key"], testKey);
    assert.deepEqual(JSON.parse(request.body), {
      text: "Stop ahead", model_id: "eleven_flash_v2_5", language_code: "en",
    });
    assert.equal(request.redirect, "error");
    return new Response(new Uint8Array([0, 1, 2, 3]));
  };
  await withServer({ apiKey: testKey, fetchProvider }, async (base) => {
    const response = await speech(base, { text: "Stop ahead", language: "en" });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [0, 1, 2, 3]);
  });
});

test("session endpoint returns only a single-use token", async () => {
  const fetchProvider = async (url, request) => {
    assert.match(url, /\/single-use-token\/realtime_scribe$/);
    assert.equal(request.headers["xi-api-key"], testKey);
    return Response.json({ token: "mock-session-token", secret: testKey });
  };
  await withServer({ apiKey: testKey, fetchProvider }, async (base) => {
    const response = await token(base);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { token: "mock-session-token" });
  });
});

test("explicit document and message speech can use automatic language detection", async () => {
  const fetchProvider = async (url, request) => {
    const body = JSON.parse(request.body);
    assert.equal(body.text, "नमस्ते, Guide Agent");
    assert.equal(body.language_code, undefined);
    return new Response(new Uint8Array([0, 1, 2, 3]));
  };
  await withServer({ apiKey: testKey, fetchProvider }, async (base) => {
    const response = await speech(base, { text: "नमस्ते, Guide Agent" });
    assert.equal(response.status, 200);
    assert.equal((await response.arrayBuffer()).byteLength, 4);
  });
});

test("malformed inputs and unknown routes do not reach ElevenLabs", async () => {
  await withServer({ apiKey: testKey, fetchProvider: () => assert.fail("Unexpected provider call") }, async (base) => {
    assert.equal((await speech(base, { text: "" })).status, 400);
    assert.equal((await speech(base, { text: "x", language: 123 })).status, 400);
    assert.equal((await speech(base, { text: "x".repeat(1001) })).status, 400);
    assert.equal((await fetch(base + "/unknown")).status, 404);
  });
});

test("provider permission and quota errors are sanitized", async () => {
  for (const [code, expected] of [[401, 502], [429, 429]]) {
    await withServer({ apiKey: testKey, fetchProvider: async () =>
      new Response("private provider details", { status: code }) }, async (base) => {
      const response = await token(base);
      assert.equal(response.status, expected);
      const text = await response.text();
      assert.doesNotMatch(text, /private provider details|mock-elevenlabs-key/);
    });
  }
});
