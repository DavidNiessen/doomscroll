import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';

async function checkAccessibility(page: Page) {
  const results = await new AxeBuilder({ page })
    .include('main')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations.map((violation) => violation.id)).toEqual([]);
}

/**
 * Updating from the About page, against a mock build that offers a new
 * version (`?mockUpdate=`). Checks the flow and its progress bar look and
 * read right; the store's rules are covered by the unit tests.
 */
test('an update is found, downloaded with progress and installed', async ({ page }) => {
  await page.goto('/?mockUpdate=0.2.0&mockLatency=300#/settings?section=about');
  const updates = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Updates' }) });

  await updates.getByRole('button', { name: 'Check for updates' }).click();
  await expect(updates.getByText('Version 0.2.0 is available.')).toBeVisible();

  await updates.getByText('What’s new').click();
  await expect(updates.getByText('What’s Changed')).toBeVisible();
  await expect(
    updates.getByRole('link', { name: /\/compare\/v0\.1\.0\.\.\.v0\.2\.0$/ }),
  ).toBeVisible();
  await checkAccessibility(page);

  await updates.getByRole('button', { name: 'Download and install' }).click();
  const bar = updates.getByRole('progressbar', { name: 'Downloading version 0.2.0…' });
  // Connecting: no size yet, so the bar moves without a value.
  await expect(bar).toBeVisible();
  await expect(bar).not.toHaveAttribute('aria-valuenow');
  // Then a value per chunk; polled often, as each shows for a moment only.
  await expect.poll(() => bar.getAttribute('aria-valuenow'), { intervals: [25] }).toMatch(/^\d+$/);
  await expect(updates.getByText('Version 0.2.0 is installed.')).toBeVisible();
  await expect(updates.getByRole('button', { name: 'Restart now' })).toBeVisible();
  await checkAccessibility(page);
});

test('a build without updates shows no update controls', async ({ page }) => {
  await page.goto('/#/settings?section=about');
  await expect(page.getByRole('button', { name: /Source code/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Updates' })).toHaveCount(0);
});
