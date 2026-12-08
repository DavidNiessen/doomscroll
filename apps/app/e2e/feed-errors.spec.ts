import type { Page } from '@playwright/test';

import { boardOf, expect, feeds, test } from './fixtures';

interface Mock {
  calls: { command: string; args: Record<string, unknown> }[];
}

/** The commands the UI sent to the backend so far. */
function commands(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    (window as unknown as { __DOOMSCROLL_MOCK__: Mock }).__DOOMSCROLL_MOCK__.calls.map(
      (call) => call.command,
    ),
  );
}

test.describe('feed errors', () => {
  test('shows the check, then loads every feed that waited for it', async ({ page }) => {
    await boardOf(page, 'TikTok', ['check', 'check']);
    const [first, second] = [feeds(page).nth(0), feeds(page).nth(1)];
    await expect(first.getByRole('alert')).toHaveText(
      'TikTok wants to check you are human. Show the check to solve it.',
    );
    await expect(second.getByRole('alert')).toBeVisible();

    await first.getByRole('button', { name: 'Show the check' }).click();
    // Both feeds share TikTok's page, so both load once the check is solved.
    for (const feed of [first, second]) {
      await expect(feed.getByRole('alert')).toBeHidden();
      await expect(feed.getByRole('button', { name: 'Save' }).first()).toBeAttached();
    }
    expect(await commands(page)).toContain('feed_show_check');
  });

  test('tries again on a fresh page instead of solving the check', async ({ page }) => {
    await boardOf(page, 'TikTok', ['check']);
    const feed = feeds(page).first();
    await feed.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => commands(page)).toContain('feed_reset_session');
    // The check is still unsolved, so it asks again.
    await expect(feed.getByRole('alert')).toHaveText(/check you are human/);
  });

  test('tells a refused request apart from a check', async ({ page }) => {
    await boardOf(page, 'TikTok', ['refused']);
    const feed = feeds(page).first();
    await expect(feed.getByRole('alert')).toHaveText(
      'TikTok turned the request down. Try again; if it keeps happening, sign in.',
    );
    await expect(feed.getByRole('button', { name: 'Show the check' })).toHaveCount(0);
    await feed.getByRole('button', { name: 'Try again' }).click();
    await expect(feed.getByRole('alert')).toBeVisible();
    // The backend already dropped the refused page; no reset is needed.
    expect(await commands(page)).not.toContain('feed_reset_session');
  });
});
