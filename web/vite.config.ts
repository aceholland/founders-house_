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
        name: 'Guide — one assistant for vision, hearing and mobility',
        short_name: 'Guide',
        description: 'Offline-first assistant for blind, deaf, deafblind and mobility-impaired users.',
        theme_color: '#14171f',
        background_color: '#f7f5f0',
        display: 'standalone',
        orientation: 'portrait',
        start_url: './',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }]
      },
      workbox: {
        // The app shell and small data files are cached on install. Large models and runtimes
        // are cached the first time they are used, or all at once from Settings > Offline use.
        globPatterns: ['**/*.{js,css,html,svg,webmanifest}', 'signs/*.{json,bin}', 'maps/*.osm', 'lesson/*.vtt'],
        globIgnores: ['**/licenses/**', 'wasm/**', 'tesseract/**', 'ort/**', 'litert/**', 'assets/*.wasm'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: 'index.html',
        runtimeCaching: [
          {
            urlPattern: ({ url }: { url: URL }) => url.origin === self.location.origin && /\/(models|wasm|tesseract|tessdata|signs|lesson|maps|ort|litert)\/|\.wasm$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'guide-assets-v2',
              // These public model files are identical for script, CORS and fetch requests.
              matchOptions: { ignoreVary: true },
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
