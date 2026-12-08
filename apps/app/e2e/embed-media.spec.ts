import { boardOf, expect, feeds, test } from './fixtures';
import { fakeYouTube } from './youtube';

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
});
