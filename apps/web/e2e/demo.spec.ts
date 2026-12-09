import { expect, test } from '@playwright/test';

/**
 * The app demo as the website serves it: the built app under `demo/`, on
 * its mock backend. The app's own suite tests the UI; these tests check
 * that it survives being served from a folder of the site.
 */

const DEMO = '/demo/';

test('the demo opens on a board of sample feeds', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${String(response.status())} ${response.url()}`);
  });

  await page.goto(DEMO);
  await expect(page.getByRole('complementary', { name: 'About this demo' })).toBeVisible();
  // Several feeds, each playing a sample clip served from the demo folder.
  await expect(page.locator('video').first()).toHaveAttribute(
    'src',
    new RegExp(`^${DEMO}assets/clip-`),
  );
  await expect
    .poll(() => page.locator('video').evaluateAll((videos) => videos.length))
    .toBeGreaterThan(1);
  expect(problems).toEqual([]);
});

test('the demo notice leads to the download and can be closed', async ({ page }) => {
  await page.goto(DEMO);
  const notice = page.getByRole('complementary', { name: 'About this demo' });
  await notice.getByRole('button', { name: 'Close' }).click();
  await expect(notice).toBeHidden();
  await page.reload();
  await expect(notice).toBeHidden();

  await page.goto(DEMO);
  await page.evaluate(() => {
    sessionStorage.clear();
  });
  await page.reload();
  await page.getByRole('link', { name: 'Get the app' }).click();
  // The landing page, at the root of the site.
  await expect(page).toHaveURL(/:\d+\/#download$/);
  await expect(page.locator('#download')).toBeInViewport();
});

test('the landing page offers the demo', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Try it in your browser' }).click();
  await expect(page).toHaveURL(new RegExp(`${DEMO}(#.*)?$`));
  await expect(page.getByRole('complementary', { name: 'About this demo' })).toBeVisible();
});
