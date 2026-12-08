import { defineConfig } from 'vite';

/**
 * Builds the YouTube embed page (embed/index.html) into `dist/embed`,
 * beside the app. The app serves it from a port on 127.0.0.1 (see
 * src-tauri/src/embed.rs), so it gets its own assets folder: the server
 * hands out `/embed/…` and nothing else. Run after the app's own build,
 * which empties `dist`.
 */
export default defineConfig({
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome111' : 'safari16',
    minify: process.env.TAURI_ENV_DEBUG ? false : 'oxc',
    sourcemap: Boolean(process.env.TAURI_ENV_DEBUG),
    emptyOutDir: false,
    assetsDir: 'embed/assets',
    rolldownOptions: { input: 'embed/index.html' },
  },
});
