// Copies the offline models, wasm runtimes and media from the Android project and node_modules
// into public/ so the web app can run fully offline once cached by the service worker.
import { cpSync, mkdirSync, existsSync, readdirSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const android = resolve(root, '../app/src/main/assets');
const pub = join(root, 'public');
const nm = join(root, 'node_modules');

const inventory = {};
function copy(from, to) {
  if (!existsSync(from)) throw new Error('Required asset missing: ' + from);
  if (statSync(from).isDirectory()) {
    for (const name of readdirSync(from).sort()) copy(join(from, name), join(to, name));
    return;
  }
  mkdirSync(dirname(to), { recursive: true });
  const source = readFileSync(from);
  if (!source.length || source.subarray(0, 42).toString().startsWith('version https://git-lfs.github.com/')) {
    throw new Error('Missing asset contents: ' + from);
  }
  const name = to.slice(pub.length + 1).replaceAll('\\', '/');
  inventory[name] = { bytes: source.length, sha256: createHash('sha256').update(source).digest('hex') };
  if (!existsSync(to) || !readFileSync(to).equals(source)) cpSync(from, to);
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
copy(join(nm, 'onnxruntime-web/dist/ort-wasm-simd-threaded.wasm'), join(pub, 'ort/ort-wasm-simd-threaded.wasm'));
// LiteRT.js runtime for the Intel face-embedding model (face memory): fast and compatibility builds.
for (const f of ['litert_wasm_internal.js', 'litert_wasm_internal.wasm', 'litert_wasm_compat_internal.js', 'litert_wasm_compat_internal.wasm']) {
  copy(join(nm, '@litertjs/core/wasm', f), join(pub, 'litert', f));
}
writeFileSync(join(pub, 'asset-inventory.json'), JSON.stringify(inventory, null, 2) + '\n');
console.log(Object.keys(inventory).length, 'assets ready in public/');
