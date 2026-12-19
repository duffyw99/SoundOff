import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'SoundOff!',
        short_name: 'SoundOff',
        description: 'A social music game for friends.',
        display: 'standalone',
        start_url: '/',
        background_color: '#f5f4fb',
        theme_color: '#2f4bff',
        // Generated icons: cobalt square with a white "S" and a yellow "!". The maskable one keeps
        // the letters inside the central 60% so Android can crop it to any shape.
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // By default the service worker answers every page navigation with the cached app shell.
        // These paths are served by the server (API responses, standalone test pages), so they
        // must always go to the network.
        navigateFallbackDenylist: [/^\/api\//, /^\/internal\//, /^\/spikes\//],
      },
    }),
  ],
  server: {
    // In dev, forward API calls to the Fastify server.
    proxy: {
      '/api': 'http://localhost:8080',
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
  },
});
