// Copies the offline models, wasm runtimes and media from the Android project and node_modules
// into public/ so the web app can run fully offline once cached by the service worker.
import { cpSync, mkdirSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { unzipSync } from 'fflate';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const android = resolve(root, '../app/src/main/assets');
const pub = join(root, 'public');
const nm = join(root, 'node_modules');

function copy(from, to) {
  if (!existsSync(from)) throw new Error('Missing required asset ' + from);
  mkdirSync(dirname(to), { recursive: true });
  if (existsSync(to) && statSync(to).isFile() && statSync(to).size === statSync(from).size &&
    readFileSync(to).equals(readFileSync(from))) return;
  cpSync(from, to, { recursive: true });
}

// MediaPipe models (same files the Android app ships)
for (const f of ['efficientdet_lite0_int8.tflite', 'face_landmarker.task', 'hand_landmarker.task',
  'pose_landmarker_lite.task', 'yamnet.tflite', 'curbcut_roughness.onnx', 'intel0095_float32.tflite']) {
  copy(join(android, f), join(pub, 'models', f));
}
copy(join(android, 'tessdata/eng.traineddata'), join(pub, 'tessdata/eng.traineddata'));
copy(join(android, 'tessdata/hin.traineddata'), join(pub, 'tessdata/hin.traineddata'));
copy(join(android, 'maps/cubbon_park.osm'), join(pub, 'maps/cubbon_park.osm'));
copy(join(android, 'maps/NOTICE.txt'), join(pub, 'maps/NOTICE.txt'));
copy(join(android, 'lesson'), join(pub, 'lesson'));
for (const f of readdirSync(join(android, 'sign_reference'))) {
  copy(join(android, 'sign_reference', f), join(pub, 'signs', f));
}
copy(join(android, 'licenses'), join(pub, 'licenses'));

// Runtimes
for (const f of readdirSync(join(nm, '@mediapipe/tasks-vision/wasm'))) copy(join(nm, '@mediapipe/tasks-vision/wasm', f), join(pub, 'wasm/vision', f));
for (const f of readdirSync(join(nm, '@mediapipe/tasks-audio/wasm'))) copy(join(nm, '@mediapipe/tasks-audio/wasm', f), join(pub, 'wasm/audio', f));
copy(join(nm, 'tesseract.js/dist/worker.min.js'), join(pub, 'tesseract/worker.min.js'));
for (const f of readdirSync(join(nm, 'tesseract.js-core'))) if (/-lstm\.wasm\.js$/.test(f)) copy(join(nm, 'tesseract.js-core', f), join(pub, 'tesseract/core', f));
// Setting wasmPaths to a directory makes ONNX Runtime import the matching module
// from that directory as well as fetching the binary.
for (const file of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  copy(join(nm, 'onnxruntime-web/dist', file), join(pub, 'ort', file));
}
// LiteRT.js runtime for the Intel face-embedding model (face memory): fast and compatibility builds.
for (const f of ['litert_wasm_internal.js', 'litert_wasm_internal.wasm', 'litert_wasm_compat_internal.js', 'litert_wasm_compat_internal.wasm']) {
  copy(join(nm, '@litertjs/core/wasm', f), join(pub, 'litert', f));
}
// vosk-browser expects one model directory in a gzipped tar. Build it from the
// same pinned APK archive, with reproducible headers and no host paths.
const speech = join(pub, 'models/vosk-en-0.15.bin');
if (!existsSync(speech)) {
  const files = unzipSync(readFileSync(join(android, 'voice/vosk-model-small-en-us-0.15.zip')));
  const parts = [];
  for (const [path, bytes] of Object.entries(files)) {
    const directory = path.endsWith('/');
    const name = path.replace(/^vosk-model-small-en-us-0\.15\//, 'model/');
    if (name.length > 99 || !name.startsWith('model/') || name.includes('..')) throw new Error(name);
    const header = Buffer.alloc(512);
    header.write(name);
    const oct = (n, offset, length) => header.write(n.toString(8).padStart(length - 1, '0'), offset);
    oct(0o644, 100, 8); oct(0, 108, 8); oct(0, 116, 8);
    oct(bytes.length, 124, 12); oct(0, 136, 12);
    header.fill(32, 148, 156);
    header.write(directory ? '5' : '0', 156);
    header.write('ustar', 257); header.write('00', 263);
    oct(header.reduce((sum, b) => sum + b, 0), 148, 7);
    header[154] = 0;
    parts.push(header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512));
  }
  writeFileSync(speech, gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)])));
}
copy(join(nm, 'fflate/LICENSE'), join(pub, 'licenses/fflate-MIT.txt'));
copy(join(nm, 'uuid/LICENSE.md'), join(pub, 'licenses/uuid-MIT.txt'));
copy(join(root, 'notices'), join(pub, 'licenses'));

// Preserve the publisher notices for the locked runtime dependency tree and
// service worker. Packages without licence files are identified in the index.
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
const notices = ['Guide Agent web dependencies. See THIRD_PARTY.md for source links and model attribution.'];
for (const [path, meta] of Object.entries(lock.packages)) {
  if (!path || meta.optional || (meta.dev && !/^node_modules\/(workbox-|vite-plugin-pwa$)/.test(path))) continue;
  const dir = join(root, path);
  const files = readdirSync(dir).filter(f => /^(licen[sc]e|notice|copying)([.-].*)?$/i.test(f) && statSync(join(dir, f)).isFile());
  notices.push(`${path.slice('node_modules/'.length)} ${meta.version} · ${meta.license ?? 'see package metadata'}`);
  for (const file of files) notices.push(readFileSync(join(dir, file), 'utf8').trim());
  if (!files.length) {
    if (meta.license === 'Apache-2.0') notices.push('See Apache-2.0.txt.');
    else if (path.startsWith('node_modules/onnxruntime-')) notices.push('See ONNXRuntime-1.22.0-LICENSE.txt.');
    else notices.push('Licence declared in package metadata. No separate licence text in this npm package.');
  }
}
writeFileSync(join(pub, 'licenses/WEB_DEPENDENCIES.txt'), notices.join('\n\n') + '\n');
console.log('assets ready in public/');
