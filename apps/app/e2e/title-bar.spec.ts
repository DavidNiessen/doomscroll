import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';

/** The systems the app draws a title bar for, as the mock backend acts them. */
const SYSTEMS = [
  { name: 'Windows', query: 'mockChrome=windows' },
  {
    name: 'GNOME',
    query: `mockChrome=linux&mockChromeLayout=${encodeURIComponent('appmenu:close')}`,
  },
  {
    name: 'GTK with buttons on the left',
    query: `mockChrome=linux&mockChromeLayout=${encodeURIComponent('close,minimize,maximize:')}`,
  },
  { name: 'macOS', query: 'mockChrome=macos' },
] as const;

/** The window, as the mock backend's window controls left it. */
function mockWindow(page: Page) {
  return page.evaluate(() => {
    const mock = (
      window as unknown as {
        __DOOMSCROLL_MOCK__?: { window: { maximized: boolean; drags: number } };
      }
    ).__DOOMSCROLL_MOCK__;
    return mock ? { ...mock.window } : null;
  });
}

async function openWith(page: Page, query: string, route = '/'): Promise<void> {
  await page.goto(`/?${query}#${route}`);
  await expect(page.locator('main')).toBeVisible();
}

/**
 * The controls of the headers along the window's top edge that reach into
 * the corners the window controls take up.
 */
function controlsUnderTheTitleBar(page: Page) {
  return page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    const start = parseFloat(style.getPropertyValue('--ds-chrome-start'));
    const end = parseFloat(style.getPropertyValue('--ds-chrome-end'));
    const width = document.documentElement.clientWidth;
    const clashes: string[] = [];
    for (const element of document.querySelectorAll<HTMLElement>(
      '[data-window-drag] button, [data-window-drag] a, [data-window-drag] h1',
    )) {
      if (element.closest('[data-window-chrome]')) continue;
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.top >= 56) continue;
      if (box.left < start || box.right > width - end) {
        clashes.push(element.getAttribute('aria-label') ?? element.textContent);
      }
    }
    return { start, end, clashes };
  });
}

for (const system of SYSTEMS) {
  test.describe(`the title bar on ${system.name}`, () => {
    for (const route of ['/', '/library', '/settings']) {
      test(`keeps ${route} clear of the window controls`, async ({ page }) => {
        await openWith(page, system.query, route);
        await expect(page.locator('html')).toHaveAttribute('data-chrome', /.+/);
        const { start, end, clashes } = await controlsUnderTheTitleBar(page);
        expect(start + end).toBeGreaterThan(0);
        expect(clashes).toEqual([]);
      });
    }
  });
}

test('the title bar has no detectable accessibility problems', async ({ page }) => {
  await openWith(page, SYSTEMS[0].query);
  await page.waitForLoadState('networkidle');
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .exclude('video')
    .analyze();
  expect(results.violations.map((violation) => violation.id)).toEqual([]);
});

test('the window controls work, and keep a dialog open', async ({ page }) => {
  await openWith(page, 'mockChrome=windows');
  const controls = page.getByRole('group', { name: 'Window controls' });
  await expect(controls.getByRole('button')).toHaveCount(3);

  await page.getByRole('button', { name: 'Add feed' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  // A modal dialog hides the rest of the page from assistive technology,
  // the controls included, so they are found by what they do.
  const maximize = page.locator('[data-window-button="maximize"]');
  await maximize.click();
  await expect(maximize).toHaveAttribute('aria-label', 'Restore');
  await expect(dialog).toBeVisible();
  expect(await mockWindow(page)).toMatchObject({ maximized: true });

  await maximize.click();
  await expect(maximize).toHaveAttribute('aria-label', 'Maximize');
  expect(await mockWindow(page)).toMatchObject({ maximized: false });
});

test('the window moves by its headers, but not by their buttons', async ({ page }) => {
  await openWith(page, 'mockChrome=windows', '/settings');
  const drags = async () => (await mockWindow(page))?.drags;
  await page.getByRole('heading', { name: 'Settings', level: 1 }).click();
  await expect.poll(drags).toBe(1);
  await page.getByRole('button', { name: 'Minimize' }).click();
  await expect.poll(drags).toBe(1);
});

test('the system title bar takes over from the settings', async ({ page }) => {
  await openWith(page, 'mockChrome=windows', '/settings?section=appearance');
  const controls = page.getByRole('group', { name: 'Window controls' });
  await expect(controls).toBeVisible();

  const titleBar = page.getByRole('radiogroup', { name: 'Title bar' });
  await titleBar.getByRole('radio', { name: 'System' }).click();
  await expect(controls).toBeHidden();
  await expect(page.locator('html')).not.toHaveAttribute('data-chrome');

  await titleBar.getByRole('radio', { name: 'Doomscroll' }).click();
  await expect(controls).toBeVisible();
});

test('the setting is only there in the desktop app', async ({ page }) => {
  await page.goto('/#/settings?section=appearance');
  await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Title bar' })).toBeHidden();
  await expect(page.getByRole('group', { name: 'Window controls' })).toBeHidden();
});
