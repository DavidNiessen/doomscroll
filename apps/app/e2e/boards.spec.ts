import type { Page } from '@playwright/test';

import { boardOf, expect, feeds, feedsOnScreen, open, test } from './fixtures';

/** The providers of each feed on the board named `name`, in order. */
async function providersOf(page: Page, name: string) {
  return page.evaluate((board) => {
    const mock = (
      window as unknown as {
        __DOOMSCROLL_MOCK__: { boards: { name: string; feeds: { provider: string }[] }[] };
      }
    ).__DOOMSCROLL_MOCK__;
    return mock.boards.find((candidate) => candidate.name === board)?.feeds.map((f) => f.provider);
  }, name);
}

test.describe('boards', () => {
  test('scrolls several feeds of the same provider side by side', async ({ page }, info) => {
    await open(page);
    // The seeded board: two TikTok feeds, one YouTube, two Instagram.
    await expect(feeds(page)).toHaveCount(5);
    await expect(feeds(page).first().getByRole('button', { name: 'Save' }).first()).toBeVisible();

    const onScreen = await feedsOnScreen(page);
    if (info.project.name === 'phone') {
      // One feed at a time; the others are a swipe away.
      expect(onScreen).toBe(1);
    } else {
      expect(onScreen).toBeGreaterThanOrEqual(3);
    }
  });

  test('reaches every feed on the board', async ({ page }, info) => {
    await open(page);
    await expect(feeds(page)).toHaveCount(5);
    const last = feeds(page).last();

    if (info.project.name === 'phone') {
      // Swipe through the pager, one feed per step.
      for (let step = 0; step < 4; step += 1) {
        await feeds(page)
          .first()
          .evaluate((feed) => {
            const pager = feed.parentElement?.parentElement;
            pager?.scrollBy({ left: pager.clientWidth, behavior: 'instant' });
          });
      }
      await expect(last).toBeInViewport({ ratio: 0.9 });
    } else {
      const next = page.getByRole('button', { name: 'Next feed' });
      // Page on until the last feed shows; the button goes once it does.
      await expect(async () => {
        if (await next.isVisible()) await next.click({ timeout: 1000 });
        await expect(last).toBeInViewport({ ratio: 0.9, timeout: 1000 });
      }).toPass();
      await expect(next).toBeHidden();
    }
  });

  test('builds a board of two TikTok, one YouTube and two Instagram feeds', async ({ page }) => {
    await open(page);
    await page
      .getByRole('button', { name: /Everything/ })
      .first()
      .click();
    await page.getByRole('menuitem', { name: 'New board' }).click();
    const create = page.getByRole('dialog', { name: 'New board' });
    await create.getByLabel('Board name').fill('Five at once');
    await create.getByRole('button', { name: 'Create' }).click();

    // A new board goes straight on to its first feed.
    const dialog = page.getByRole('dialog', { name: 'Add a feed' });
    await expect(dialog).toBeVisible();

    const add = async (provider: RegExp, source?: { kind: string; value: string }) => {
      if (!(await dialog.isVisible())) {
        await page.getByRole('button', { name: 'Add feed', exact: true }).click();
      }
      await dialog.getByRole('radio', { name: provider }).click();
      if (source) {
        await dialog.getByRole('radio', { name: source.kind }).click();
        await dialog.getByRole('textbox', { name: source.kind }).fill(source.value);
      }
      // Instagram feeds need an account; the seed has one.
      if (provider.test('Instagram')) {
        await dialog.getByLabel('Account').selectOption({ label: 'Instagram' });
      }
      await dialog.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(dialog).toBeHidden();
    };

    await add(/TikTok/);
    await add(/TikTok/, { kind: 'Hashtag', value: 'cooking' });
    await add(/YouTube/);
    await add(/Instagram/);
    await add(/Instagram/, { kind: 'Creator', value: 'tinykitchen' });

    await expect(feeds(page)).toHaveCount(5);
    expect(await providersOf(page, 'Five at once')).toEqual([
      'tiktok',
      'tiktok',
      'youtube',
      'instagram',
      'instagram',
    ]);
    // Every feed loads its own videos.
    for (const feed of await feeds(page).all()) {
      await feed.scrollIntoViewIfNeeded();
      await expect(feed.getByRole('button', { name: 'Save' }).first()).toBeAttached();
    }
  });

  test('limits the video length of one feed only', async ({ page }) => {
    // Every mock video is six seconds long.
    await boardOf(page, 'TikTok', ['calm', 'busy']);
    const [limited, other] = [feeds(page).first(), feeds(page).nth(1)];
    const menu = limited.locator('header').getByRole('button', { name: 'More' });
    await expect(limited.getByRole('button', { name: 'Save' }).first()).toBeAttached();

    await menu.click();
    await page.getByRole('menuitem', { name: 'Edit feed' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit feed' });
    await dialog.getByLabel('Shortest video').selectOption('10');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();

    // The loaded videos leave the feed, and no new one fits.
    await expect(limited.getByText(/hidden by your filters/)).toBeVisible();
    await expect(limited.getByRole('button', { name: 'Save' })).toHaveCount(0);
    await expect(other.getByRole('button', { name: 'Save' }).first()).toBeAttached();

    await menu.click();
    await page.getByRole('menuitem', { name: 'Edit feed' }).click();
    await expect(dialog.getByLabel('Shortest video')).toHaveValue('10');
    await expect(dialog.getByLabel('Longest video')).toHaveValue('any');
  });

  test('saves a video to the library', async ({ page }, info) => {
    await open(page);
    const save = feeds(page).first().getByRole('button', { name: 'Save', exact: true }).first();
    await save.click();
    await expect(page.getByText('Saved to your library')).toBeVisible();

    const library =
      info.project.name === 'phone'
        ? page.getByRole('navigation', { name: 'Boards' }).getByRole('link', { name: 'Library' })
        : page.getByRole('link', { name: 'Library' }).first();
    await library.click();
    // 14 seeded saves, and this one.
    await expect(page.getByRole('button', { name: /Play the video by/ })).toHaveCount(15);
  });
});
