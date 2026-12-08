import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';

import { expect, feeds, open, test } from './fixtures';

/** What the current video of a feed is doing: the one playing, or the first one loaded. */
function video(feed: Locator) {
  return feed.evaluate((section) => {
    const videos = [...section.querySelectorAll('video')];
    const current = videos.find((candidate) => !candidate.paused) ?? videos[0];
    return current
      ? {
          playing: !current.paused,
          muted: current.muted,
          rate: current.playbackRate,
          loop: current.loop,
        }
      : null;
  });
}

/** The notice a keyboard command shows over a feed. */
function notice(feed: Locator): Locator {
  return feed.getByRole('status');
}

/** Waits until the board shows its five feeds, playing. */
async function board(page: Page): Promise<void> {
  await open(page);
  await expect(feeds(page)).toHaveCount(5);
  await expect.poll(async () => (await video(feeds(page).first()))?.playing).toBe(true);
}

/** Shows the controls of a feed's video by moving the mouse over it. */
async function showControls(feed: Locator): Promise<Locator> {
  const box = await feed.boundingBox();
  if (!box) throw new Error('The feed is not on screen.');
  const page = feed.page();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
  await page.mouse.move(box.x + box.width / 2 + 4, box.y + box.height / 3 + 4);
  const controls = feed.getByRole('group', { name: 'Playback controls' }).first();
  await expect(controls).toBeVisible();
  return controls;
}

test.describe('sound and focus', () => {
  // The pointer would move the focus; these tests use the keyboard alone.
  test.skip(({ isMobile }) => isMobile, 'Keyboard shortcuts are for keyboards.');

  test.beforeEach(async ({ page }) => {
    await board(page);
    // Keep the pointer away from the feeds, so it does not move the focus.
    await page.mouse.move(1, 1);
  });

  test('listens to one feed while another has the focus', async ({ page }) => {
    const [first, second] = [feeds(page).nth(0), feeds(page).nth(1)];
    await page.keyboard.press('Shift+Digit2');
    await expect(second).toHaveAttribute('data-sound', 'true');
    await expect(notice(second).filter({ hasText: 'Listening to this feed only' })).toBeVisible();

    await page.keyboard.press('1');
    await expect(first).toHaveAttribute('data-focused', 'true');
    // The sound stays where it was locked.
    await expect(second).toHaveAttribute('data-sound', 'true');
    await expect(first).not.toHaveAttribute('data-sound');
    await expect.poll(async () => (await video(second))?.muted).toBe(false);
    await expect.poll(async () => (await video(first))?.muted).toBe(true);

    // A keeps the sound on the focused feed instead.
    await page.keyboard.press('a');
    await expect(first).toHaveAttribute('data-sound', 'true');
    await expect(second).not.toHaveAttribute('data-sound');
    await expect(notice(first).filter({ hasText: 'The sound stays on this feed' })).toBeVisible();
  });

  test('pauses the other feeds and plays them again', async ({ page }) => {
    await page.keyboard.press('1');
    await page.keyboard.press('p');
    await expect(
      notice(feeds(page).first()).filter({ hasText: 'Other feeds paused' }),
    ).toBeVisible();
    await expect.poll(async () => (await video(feeds(page).nth(1)))?.playing).toBe(false);
    expect((await video(feeds(page).first()))?.playing).toBe(true);

    await page.keyboard.press('p');
    await expect.poll(async () => (await video(feeds(page).nth(1)))?.playing).toBe(true);
  });

  test('changes speed, repeat and volume by keyboard', async ({ page }) => {
    const first = feeds(page).first();
    await page.keyboard.press('1');
    await page.keyboard.press('>');
    await expect(notice(first).filter({ hasText: 'Speed 1.25×' })).toBeVisible();
    await expect.poll(async () => (await video(first))?.rate).toBe(1.25);

    await page.keyboard.press('Shift+R');
    await expect(notice(first).filter({ hasText: 'Repeat off' })).toBeVisible();
    await expect.poll(async () => (await video(first))?.loop).toBe(false);

    await page.keyboard.press('-');
    await expect(notice(first).filter({ hasText: /Volume \d+ %/ })).toBeVisible();
  });

  test('moves the focused feed along the board', async ({ page }) => {
    const titles = () => feeds(page).locator('h2').allTextContents();
    const before = await titles();
    await page.keyboard.press('1');
    await page.keyboard.press('Shift+L');
    await expect.poll(titles).toEqual([before[1], before[0], ...before.slice(2)]);
  });

  test('lists every group of shortcuts in the help', async ({ page }) => {
    await page.keyboard.press('Shift+Slash');
    const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    for (const group of ['Videos', 'Feeds and sound', 'Playback', 'App']) {
      await expect(help.getByRole('heading', { name: group })).toBeVisible();
    }
    await expect(help.getByText('Listen only to feed 1–9')).toBeVisible();
  });
});

test.describe('playback controls', () => {
  test('change the speed and repeat of one feed', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Touch screens show the controls on pause; see the next test.');
    await board(page);
    const first = feeds(page).first();
    const controls = await showControls(first);

    await controls.getByRole('button', { name: /^Speed/ }).click();
    await page.getByRole('menuitemradio', { name: '1.5×' }).click();
    await expect.poll(async () => (await video(first))?.rate).toBe(1.5);
    // Other feeds keep their own speed.
    expect((await video(feeds(page).nth(1)))?.rate).toBe(1);

    const repeat = (await showControls(first)).getByRole('button', { name: 'Repeat' });
    await expect(repeat).toHaveAttribute('aria-pressed', 'true');
    await repeat.click();
    await expect(repeat).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(async () => (await video(first))?.loop).toBe(false);
  });

  test('show when a video is paused, and play it again', async ({ page }) => {
    await board(page);
    const first = feeds(page).first();
    await page.keyboard.press('1');
    await page.keyboard.press('Space');
    const controls = first.getByRole('group', { name: 'Playback controls' }).first();
    await expect(controls).toBeVisible();
    await expect.poll(async () => (await video(first))?.playing).toBe(false);

    await controls.getByRole('button', { name: 'Play' }).click();
    await expect.poll(async () => (await video(first))?.playing).toBe(true);
  });

  test('have no detectable accessibility problems', async ({ page }) => {
    await board(page);
    await page.keyboard.press('1');
    await page.keyboard.press('Space');
    await expect(
      feeds(page).first().getByRole('group', { name: 'Playback controls' }).first(),
    ).toBeVisible();
    const results = await new AxeBuilder({ page })
      .include('section[data-feed-id]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .exclude('video')
      .analyze();
    expect(results.violations.map((violation) => violation.id)).toEqual([]);
  });
});
