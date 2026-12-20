// Run after Vite and again against the actual assets synced into the Android host.
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = resolve(root, process.argv[2] || 'dist');
const read = name => readFileSync(join(dir, name), 'utf8');
const json = name => JSON.parse(read(name));
assert.match(read('index.html'), /<title>Riri<\/title>/, 'Old or unrelated app in contest output');
assert.equal(json('manifest.webmanifest').short_name, 'Riri');
const inventory = json('asset-inventory.json');
const files = Object.keys(inventory);
for (const expected of ['models/efficientdet_lite0_int8.tflite','models/yamnet.tflite','models/face_landmarker.task',
    'models/hand_landmarker.task','models/pose_landmarker_lite.task','models/intel0095_float32.tflite','models/curbcut_roughness.onnx',
    'tessdata/eng.traineddata','tessdata/hin.traineddata','maps/cubbon_park.osm','licenses/THIRD_PARTY.md',
    'paddleocr/detector.onnx','paddleocr/english.onnx','paddleocr/devanagari.onnx','paddleocr/tamil.onnx','paddleocr/telugu.onnx',
    'ort/ort-wasm-simd-threaded.mjs',
    'models/mobilenet_v3_small.tflite','licenses/MobileNetV3.md',
    'models/distilbert-squad.onnx','models/distilbert-vocab.txt','licenses/DistilBERT.md',
    'wasm/vision/vision_wasm_internal.wasm','wasm/audio/audio_wasm_internal.wasm','lesson/school.mp4']) {
  assert.ok(inventory[expected], 'Missing inventory entry for ' + expected);
}
assert.ok(files.filter(n => n.startsWith('signs/')).length >= 30, 'Sign examples missing');
for (const name of files) {
  const data = readFileSync(join(dir, name));
  assert.equal(data.length, inventory[name].bytes, name);
  assert.equal(createHash('sha256').update(data).digest('hex'), inventory[name].sha256, name);
}
for (const {url, bytes} of json('offline-assets.json').files) {
  assert.equal(readFileSync(join(dir, url)).length, bytes, url);
}
const forbidden = /upi:\/\/|upiPlugin|handOverToUpi|(?:["'\x60])(?:sms|tel|mailto|intent|whatsapp):|https?:\/\/wa\.me\/|\b(?:navigator|Share)\.share\(/i;
let hasRehearsal = false;
for (const name of readdirSync(join(dir, 'assets')).filter(n => n.endsWith('.js'))) {
  const code = read('assets/' + name);
  const match = code.match(forbidden);
  if (match) throw new Error('Outbound action marker in ' + name + ' (' + match[0] + ')');
  if (code.includes('RIRI:DEMO:SHARMA')) hasRehearsal = true;
}
assert.ok(hasRehearsal, 'Missing practice checkout');
if (process.argv[2]) {
  const config = json('../capacitor.config.json');
  assert.equal(config.appId,'org.guideagent.web.contest');
  assert.equal(config.android.loggingBehavior, 'none');
  assert.equal(config.server.url, undefined);
  assert.deepEqual(json('../capacitor.plugins.json').map(p => p.pkg).sort(),
    ['@capacitor-community/speech-recognition','@capacitor-community/text-to-speech','@capacitor/filesystem'].sort());
}
console.log('Verified Riri contest bundle and ' + files.length + ' offline assets.');
