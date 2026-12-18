import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { ocrAssets } from './scripts/ocrAssets';

// Relative base so the built app works from any folder or host (GitHub Pages, Netlify, a USB stick served locally...).
export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.1.0'),
    // Shown in Settings so people can tell which update they have (e.g. "2026-12-14 · d2d38a6").
    __APP_BUILD__: JSON.stringify(`${new Date().toISOString().slice(0, 10)}${process.env.GITHUB_SHA ? ` · ${process.env.GITHUB_SHA.slice(0, 7)}` : ''}`),
  },
  build: { target: 'es2020', sourcemap: false },
  plugins: [
    ocrAssets(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false, // registered manually in src/main.ts
      includeAssets: ['icons/*.png', 'icons/*.svg'],
      manifest: {
        // Keep in step with APP_NAME in src/lib/brand.ts.
        name: 'M&D Financing',
        short_name: 'M&D Financing',
        description: 'Private personal finance planner. Your data stays on this device.',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#060912',
        theme_color: '#060912',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,webmanifest,mjs,wasm}'],
        // The scan reader (~7 MB) is not part of the install; it is downloaded from this app's own site
        // the first time someone reads a scan or photo, then kept for offline use.
        globIgnores: ['ocr/**'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: 'index.html',
        // Never cache anything cross-origin (exchange rates are cached by the app itself, in IndexedDB).
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.includes('/ocr/'),
            handler: 'CacheFirst',
            options: { cacheName: 'ocr-v7', expiration: { maxEntries: 10 } },
          },
        ],
      },
    }),
  ],
});
