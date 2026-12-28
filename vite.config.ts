import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { VitePWA } from 'vite-plugin-pwa';

// MahdiLogisim — classic Logisim 2.7.2 rebuilt for the browser.
// Static site: builds to /dist and deploys to Cloudflare Pages.
export default defineConfig({
  plugins: [
    svelte(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'img/*.png', 'icons/*.gif'],
      manifest: {
        id: '/',
        lang: 'en',
        name: 'MahdiLogisim',
        short_name: 'MahdiLogisim',
        description:
          'Classic Logisim 2.7.2 digital logic circuit designer and simulator in the browser.',
        theme_color: '#f0f0f0',
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/img/pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/img/pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/img/pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,gif,svg,woff2}'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
});
