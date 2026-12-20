// Single-file presentation build. Keep the same React components and simulation logic.
// The full offline model packs are available in the Android build.
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const folder = resolve(process.argv[2] || 'release');
const result = await build({
  configFile: false, publicDir: false, base: './', mode: 'contest',
  plugins: [react(), {
    name: 'portable-offline',
    resolveId(id) { if (id === 'virtual:pwa-register') return '\0skip-pwa'; },
    load(id) { if (id === '\0skip-pwa') return 'export function registerSW(){}'; }
  }],
  build: {
    write: false, target: 'es2021', modulePreload: false, cssCodeSplit: false,
    rollupOptions: { input:'src/main.tsx', output: { inlineDynamicImports:true } }
  }
});
const chunks = result.output.filter(o => o.type === 'chunk');
if (chunks.length !== 1) throw new Error('Expected exactly one application bundle');
const css = result.output.filter(o => o.fileName.endsWith('.css')).map(o => o.source).join('\n');
const code = chunks[0].code.replace(/<\/script/gi, '<\\/script');
const html = readFileSync('index.html','utf8')
  .replace(/<link[^>]*>/g,'')
  .replace('</head>', () => '<style>'+css+'</style></head>')
  .replace(/<script[^>]+src="[^"]*main.tsx"[^>]*><\/script>/, () => '<script type="module">'+code+'</script>');
if (html.includes('main.tsx') || !html.includes('RIRI:DEMO:SHARMA')) throw new Error('Could not package the practice flow');
mkdirSync(folder,{recursive:true});
writeFileSync(resolve(folder,'Riri-Prototype.html'),html);
console.log('Saved single-file browser prototype to',folder);
