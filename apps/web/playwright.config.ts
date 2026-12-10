import { defineConfig, devices } from '@playwright/test';

const port = 4331;
// A Chromium to use instead of Playwright's own download, e.g. one that
// comes with the machine.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;

/** End-to-end tests of the built website, at phone and desktop sizes. */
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
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  // `--ignore-lock` lets it run beside a preview server of your own. The
  // tests expect a site without a release (see `open` in the tests), so
  // the build does not ask GitHub for the real one either.
  webServer: {
    command: `pnpm build && pnpm exec astro preview --port ${port} --ignore-lock`,
    env: { SITE_RELEASE: 'none' },
    url: `http://localhost:${port}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
