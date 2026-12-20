import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [
    // `npm run phone` serves over HTTPS on your network: phones only allow the camera on secure pages.
    ...(mode === 'phone' ? [basicSsl()] : []),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: null, // registered in main.tsx, and skipped inside the Android app
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Riri',
        short_name: 'Riri',
        description: 'Offline-first assistant for blind, deaf, deafblind and mobility-impaired users.',
        theme_color: '#fcf6e9',
        background_color: '#fcf6e9',
        display: 'standalone',
        orientation: 'any',
        start_url: './',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }]
      },
      workbox: {
        // The app shell and small data files are cached on install. Large models and runtimes
        // are cached the first time they are used, or all at once from Settings > Offline use.
        globPatterns: ['**/*.{js,css,html,svg,webmanifest}', 'signs/*.{json,bin}', 'maps/*.osm', 'lesson/*.vtt'],
        globIgnores: ['**/licenses/**', 'wasm/**', 'tesseract/**', 'ort/**', 'litert/**', 'assets/*.wasm'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallback: 'index.html',
        runtimeCaching: [
          {
            urlPattern: ({ url }: { url: URL }) => /\/(models|wasm|tesseract|tessdata|paddleocr|signs|lesson|maps|ort|litert|walkthrough)\/|\.wasm$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'riri-assets',
              rangeRequests: true,
              cacheableResponse: { statuses: [0, 200] }
            }
          }
        ]
      }
    })
  ],
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  build: { target: 'es2021', chunkSizeWarningLimit: 2000 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] }
}) as any);
