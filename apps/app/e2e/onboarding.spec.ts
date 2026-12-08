import { expect, feeds, open, test } from './fixtures';

test('a first run ends on a board of the picked template', async ({ page }) => {
  await open(page, '/', { fresh: true });
  await expect(page.getByRole('heading', { name: 'Welcome to Doomscroll' })).toBeVisible();
  await page.getByRole('button', { name: 'Get started' }).click();

  await page.getByRole('radio', { name: /Double TikTok/ }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  // Signing in is optional.
  await page.getByRole('button', { name: 'Skip for now' }).click();

  await expect(feeds(page)).toHaveCount(2);
  await expect(feeds(page).first().getByRole('button', { name: 'Save' }).first()).toBeAttached();
});
