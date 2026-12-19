import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Adapt the Apache-2.0 vosk-browser 0.0.8 worker for an ephemeral decoder.
// The PWA already caches the compressed pack. Mounting a second IDBFS copy
// can leave "load" pending forever in restricted browsers and on low storage.
// The pinned build emits a small, fixed set of short USTAR paths. Populate
// MEMFS explicitly so the decoder sees every nested file before Model().
async function provision(fs, url, root) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error('Missing local speech pack');
  const blocks = new Uint8Array(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const field = (start, n) => new TextDecoder().decode(blocks.subarray(start, start + n)).split('\0')[0];
  let pos = 0;
  while (pos + 512 <= blocks.length && blocks[pos]) {
    const name = field(pos, 100);
    if (!/^model\/[a-zA-Z0-9._\-/]*$/.test(name) || name.includes('..')) throw new Error('Invalid path');
    const length = Number.parseInt(field(pos + 124, 12), 8);
    pos += 512;
    if (!Number.isSafeInteger(length) || length < 0 || pos + length > blocks.length) throw new Error('Truncated model');
    if (!name.endsWith('/')) {
      const file = root + name.slice(5);
      fs.mkdirTree(file.slice(0, file.lastIndexOf('/')));
      fs.writeFile(file, blocks.subarray(pos, pos + length));
    }
    pos += Math.ceil(length / 512) * 512;
  }
  if (!fs.stat(root + '/am/final.mdl').size) throw new Error('Invalid model');
}

function buildVoiceRuntime(modules, pub) {
  const js = readFileSync(join(modules, 'vosk-browser/dist/vosk.js'), 'utf8');
  let patched = false;
  const runtime = js.replace(/createBase64WorkerFactory\('([A-Za-z0-9+/=]+)'/, (wrapper, data) => {
    const worker = Buffer.from(data, 'base64').toString('utf8');
    const mount = 'this.Vosk.FS.mount(this.Vosk.IDBFS, {}, storagePath);';
    if (!worker.includes(mount) || !worker.includes('this.Vosk.syncFilesystem(false)')) throw Error('Unknown Vosk worker version');
    const adapted = worker.replace(mount, '')
      .replace('this.Vosk.syncFilesystem(true)', 'Promise.resolve()')
      .replace('this.Vosk.syncFilesystem(false)', 'Promise.resolve()')
      .replace('this.Vosk.downloadAndExtract(fullModelUrl.toString(), modelPath)',
        '(' + provision.toString() + ')(this.Vosk.FS, fullModelUrl.toString(), modelPath)');
    patched = true;
    return wrapper.replace(data, Buffer.from(adapted).toString('base64'));
  });
  if (!patched) throw Error('Vosk worker not found');
  mkdirSync(join(pub, 'wasm'), { recursive: true });
  writeFileSync(join(pub, 'wasm/vosk-0.0.8-local.js'),
    '// Modified for Guide Agent. In-memory model filesystem. vosk-browser Apache-2.0.\n' + runtime);
}

const base = fileURLToPath(new URL('../', import.meta.url));
buildVoiceRuntime(join(base, 'node_modules'), join(base, 'public'));
