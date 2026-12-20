// After the build, lists every large file the app may need offline (models, runtimes, media),
// so Settings > "Download for offline use" can cache them all in one go.
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = resolve(dirname(fileURLToPath(import.meta.url)), process.env.RIRI_STAGED_BUILD==='1'?'../dist52':'../dist');
const files = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) { if (name !== 'licenses') walk(p); continue; }
    const rel = relative(dist, p).split('\\').join('/');
    if (/^(models|wasm|tesseract|tessdata|paddleocr|signs|lesson|ort|litert|maps|walkthrough)\//.test(rel) || /^assets\/.*\.wasm$/.test(rel)) files.push({ url: rel, bytes: s.size });
  }
}
walk(dist);
const total = files.reduce((a, f) => a + f.bytes, 0);
writeFileSync(join(dist, 'offline-assets.json'), JSON.stringify({ total, files }, null, 1));
console.log(`offline-assets.json: ${files.length} files, ${(total / 1048576).toFixed(1)} MB`);
