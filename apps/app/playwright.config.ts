import { defineConfig, devices } from '@playwright/test';

const port = 1430;
const outDir = 'node_modules/.e2e-dist';
// A Chromium to use instead of Playwright's own download, e.g. one that
// comes with the machine.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;

/**
 * End-to-end tests of the UI against the in-browser mock backend, at the
 * sizes the app is laid out for.
 */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'off',
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    { name: 'tablet', use: { ...devices['Galaxy Tab S4 landscape'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  // A production build (with the mock backend) rather than the dev
  // server: closer to what ships, and it runs beside `pnpm dev`.
  webServer: {
    command: [
      `pnpm exec vite build --mode e2e --outDir ${outDir} --emptyOutDir`,
      // The YouTube embed page, at /embed/ as in the app.
      `pnpm exec vite build --config vite.embed.config.ts --mode e2e --outDir ${outDir}`,
      `pnpm exec vite preview --outDir ${outDir} --port ${port} --strictPort`,
    ].join(' && '),
    // The address the server listens on (see vite.config.ts).
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: !process.env.CI,
  },
});
