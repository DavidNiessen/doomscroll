import { expect, type Page, test as base } from '@playwright/test';

/**
 * Every test fails on an uncaught error or a console error in the page,
 * so a broken screen cannot pass because the asserted text still shows.
 */
export const test = base.extend<{ errors: string[] }>({
  errors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await use(errors);
      expect(errors, 'errors in the page').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** Opens the app at `route` (a hash route); `fresh` starts with no data. */
export async function open(page: Page, route = '/', { fresh = false } = {}): Promise<void> {
  await page.goto(`/${fresh ? '?mock=fresh' : ''}#${route}`);
}

/** The feed columns on the board. */
export function feeds(page: Page) {
  return page.locator('section[data-feed-id]');
}

/** How many feed columns are fully on screen. */
export async function feedsOnScreen(page: Page): Promise<number> {
  const all = await feeds(page).all();
  const shown = await Promise.all(
    all.map((feed) =>
      feed.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return box.width > 0 && box.left >= -1 && box.right <= window.innerWidth + 1;
      }),
    ),
  );
  return shown.filter(Boolean).length;
}

/**
 * Builds a new board of `provider`'s hashtag feeds through the UI, one per
 * tag; see the mock backend for the tags that behave on purpose.
 */
export async function boardOf(
  page: Page,
  provider: 'TikTok' | 'YouTube' | 'Instagram',
  tags: string[],
): Promise<void> {
  await open(page);
  await page
    .getByRole('button', { name: /Everything/ })
    .first()
    .click();
  await page.getByRole('menuitem', { name: 'New board' }).click();
  const create = page.getByRole('dialog', { name: 'New board' });
  await create.getByLabel('Board name').fill('Testing');
  await create.getByRole('button', { name: 'Create' }).click();

  // A new board goes straight on to its first feed.
  const dialog = page.getByRole('dialog', { name: 'Add a feed' });
  await expect(dialog).toBeVisible();
  for (const tag of tags) {
    if (!(await dialog.isVisible())) {
      await page.getByRole('button', { name: 'Add feed', exact: true }).click();
    }
    await dialog.getByRole('radio', { name: new RegExp(provider) }).click();
    await dialog.getByRole('radio', { name: 'Hashtag' }).click();
    await dialog.getByRole('textbox', { name: 'Hashtag' }).fill(tag);
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(dialog).toBeHidden();
  }
  await expect(feeds(page)).toHaveCount(tags.length);
}
