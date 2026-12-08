import type { Page } from '@playwright/test';

import { boardOf, expect, feeds, test } from './fixtures';
import { fakeYouTube } from './youtube';

/** How long the app waits for the embed page; see `EmbedMedia`. */
const PLAYER_TIMEOUT_MS = 15_000;

/** Answers the embed page's address with a page that is not the player. */
async function replacePage(page: Page): Promise<() => Promise<void>> {
  const isEmbedPage = (url: URL) => url.hostname === '127.0.0.1' && url.pathname === '/embed/';
  await page.route(isEmbedPage, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Some other page</h1>' }),
  );
  return () => page.unroute(isEmbedPage);
}

/**
 * YouTube Shorts in a feed: the app frames the embed page it serves on
 * another origin (127.0.0.1, as in the app) and drives it with messages.
 */
test.describe('YouTube Shorts', () => {
  test('play through the embed page the app serves', async ({ page }) => {
    await fakeYouTube(page);
    await boardOf(page, 'YouTube', ['embed']);
    const frame = feeds(page).first().locator('iframe').first();

    await expect(frame).toHaveAttribute(
      'src',
      /^http:\/\/127\.0\.0\.1:\d+\/embed\/\?v=[\w-]{11}&muted=1$/,
    );
    const embed = frame.contentFrame();
    await expect(embed.locator('#player')).toHaveAttribute('data-video-id', /^[\w-]{11}$/);
    // The app said hello, heard the page was ready and told it to play.
    await expect(embed.locator('body')).toHaveAttribute('data-state', 'playing');
  });

  test('says the player did not load, and never shows another page', async ({ page }) => {
    await page.clock.install();
    await fakeYouTube(page);
    const restore = await replacePage(page);
    await boardOf(page, 'YouTube', ['embed']);
    const feed = feeds(page).first();
    const frame = feed.locator('iframe').first();

    await expect(frame.contentFrame().getByRole('heading')).toHaveText('Some other page');
    await expect(frame).toBeHidden();
    await page.clock.fastForward(PLAYER_TIMEOUT_MS);
    await expect(feed.getByRole('alert')).toHaveText("YouTube's player did not load.");

    // Once the page is back, trying again plays.
    await restore();
    await feed.getByRole('button', { name: 'Try again' }).click();
    await expect(feed.getByRole('alert')).toBeHidden();
    await expect(frame).toBeVisible();
    await expect(frame.contentFrame().locator('body')).toHaveAttribute('data-state', 'playing');
  });

  test('says a video YouTube will not play cannot be played', async ({ page }) => {
    await fakeYouTube(page, 'unplayable');
    await boardOf(page, 'YouTube', ['embed']);
    const feed = feeds(page).first();
    // The page says so at once; nothing waits for the player to time out.
    await expect(feed.getByRole('alert')).toHaveText('This video cannot be played.');
  });
});
