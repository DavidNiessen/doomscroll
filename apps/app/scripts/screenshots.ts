/**
 * Takes the screenshots in `assets/screenshots/` that the README shows:
 * the sample board at desktop size in both themes, and on a phone. They
 * come from the app itself, on its in-browser mock backend, so they can be
 * taken again whenever the interface changes:
 *
 *   pnpm --filter @doomscroll/app screenshots
 */
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { chromium, devices, type Page } from '@playwright/test';
import { createServer } from 'vite';

const OUT_DIR = fileURLToPath(new URL('../../../assets/screenshots/', import.meta.url));

/** Waits until the board shows its feeds, with their first videos. */
async function boardReady(page: Page): Promise<void> {
  await page.locator('section[data-feed-id]').first().waitFor();
  await page.waitForLoadState('networkidle');
  // Let the first videos start and the columns settle.
  await page.waitForTimeout(1500);
}

const server = await createServer({
  configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
  server: { port: 1430, strictPort: false },
  logLevel: 'warn',
});
await server.listen();
const url = server.resolvedUrls?.local[0];
if (!url) throw new Error('The dev server did not say where it listens.');

const browser = await chromium.launch(
  // A browser of your own instead of Playwright's download, as in the e2e tests.
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : {},
);
try {
  await mkdir(OUT_DIR, { recursive: true });

  for (const colorScheme of ['dark', 'light'] as const) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      colorScheme,
    });
    await page.goto(url);
    await boardReady(page);
    await page.screenshot({ path: `${OUT_DIR}board-${colorScheme}.png` });
    await page.close();
  }

  const phone = await browser.newPage({ ...devices['iPhone 15'], colorScheme: 'dark' });
  await phone.goto(url);
  await boardReady(phone);
  await phone.screenshot({ path: `${OUT_DIR}board-phone.png` });
  await phone.close();

  console.warn(`Saved the screenshots in ${OUT_DIR}`);
} finally {
  await browser.close();
  await server.close();
}
