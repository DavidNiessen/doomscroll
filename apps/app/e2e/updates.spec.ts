import AxeBuilder from '@axe-core/playwright';

import { expect, test } from './fixtures';

/**
 * Updating from the About page, against a mock build that offers a new
 * version (`?mockUpdate=`). Checks the flow and its progress bar look and
 * read right; the store's rules are covered by the unit tests.
 */
test('an update is found, downloaded with progress and installed', async ({ page }) => {
  await page.goto('/?mockUpdate=0.2.0&mockLatency=150#/settings?section=about');
  const updates = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Updates' }) });

  await updates.getByRole('button', { name: 'Check for updates' }).click();
  await expect(updates.getByText('Version 0.2.0 is available.')).toBeVisible();

  await updates.getByRole('button', { name: 'Download and install' }).click();
  await expect(
    updates.getByRole('progressbar', { name: 'Downloading version 0.2.0…' }),
  ).toBeVisible();
  await expect(updates.getByText('Version 0.2.0 is installed.')).toBeVisible();
  await expect(updates.getByRole('button', { name: 'Restart now' })).toBeVisible();

  const results = await new AxeBuilder({ page })
    .include('main')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations.map((violation) => violation.id)).toEqual([]);
});

test('a build without updates shows no update controls', async ({ page }) => {
  await page.goto('/#/settings?section=about');
  await expect(page.getByRole('button', { name: /Source code/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Updates' })).toHaveCount(0);
});
