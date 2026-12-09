/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `TAURI_DEV_HOST` is set by the Tauri CLI when developing on a physical
// mobile device so the dev server is reachable over the local network.
const host = process.env.TAURI_DEV_HOST;

// Everywhere else the servers listen on 127.0.0.1 by name, not on
// `localhost`: the mock backend frames the YouTube embed page from
// 127.0.0.1 while the app runs on localhost, so it has an origin of its
// own (see `embed_page_url` in src/mock/backend.ts). Where `localhost`
// resolves to ::1 first (macOS, GitHub's runners) a server on `localhost`
// listens on ::1 alone and 127.0.0.1 is refused. Browsers still reach
// http://localhost on 127.0.0.1.
const loopback = '127.0.0.1';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host ?? loopback,
    ...(host ? { ws: { protocol: 'ws', host, port: 1421 } } : {}),
    watch: { ignored: ['**/src-tauri/**'] },
  },
  preview: { host: loopback },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome111' : 'safari16',
    minify: process.env.TAURI_ENV_DEBUG ? false : 'oxc',
    sourcemap: Boolean(process.env.TAURI_ENV_DEBUG),
  },
  test: {
    environment: 'jsdom',
    globals: false,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
  },
});
