/**
 * Builds the app's website demo into `dist/demo/`, after Astro built the
 * rest of the site: the real UI on the in-browser mock backend, with the
 * sample videos and nothing that talks to a provider. It runs the app's
 * own Vite, so it builds exactly as the app does.
 *
 *   pnpm --filter @doomscroll/web build
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** Where the site is served from; the same default as `astro.config.mjs`. */
const siteBase = (process.env.SITE_BASE ?? '/doomscroll').replace(/\/$/, '');
const base = `${siteBase}/demo/`;
const outDir = fileURLToPath(new URL('../dist/demo/', import.meta.url));

const result = spawnSync(
  'pnpm',
  [
    '--filter',
    '@doomscroll/app',
    'exec',
    'vite',
    'build',
    '--mode',
    'demo',
    '--base',
    base,
    '--outDir',
    outDir,
    '--emptyOutDir',
  ],
  // Windows runs pnpm through its `.cmd` shim, which needs a shell.
  { stdio: 'inherit', shell: process.platform === 'win32' },
);

if (result.status !== 0) {
  console.error(`The demo build failed (exit code ${String(result.status)}).`);
  process.exit(result.status ?? 1);
}
console.warn(`Built the demo into ${outDir}, served at ${base}`);
