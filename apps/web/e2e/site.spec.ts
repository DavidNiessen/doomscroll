import { readdirSync } from 'node:fs';

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

/**
 * The landing page and the docs as a reader meets them, at desktop and
 * phone sizes: accessible, without sideways scrolling, without errors in
 * the console, and without links into nowhere.
 */

const BASE = '/doomscroll/';

/** Every docs page, found where they are written, so none is forgotten. */
const DOCS = readdirSync(new URL('../src/content/docs/docs/', import.meta.url))
  .filter((file) => file.endsWith('.mdx'))
  .map((file) => file.replace(/\.mdx$/, ''))
  .map((slug) => ({
    name: `docs: ${slug}`,
    path: slug === 'index' ? `${BASE}docs/` : `${BASE}docs/${slug}/`,
  }));

const PAGES = [{ name: 'landing page', path: BASE }, ...DOCS];

/**
 * Opens a page and collects what it logs as an error, so the test can
 * insist on none. The GitHub API is answered with "no release yet" so
 * the download buttons never wait on the network.
 */
async function open(page: Page, path: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://api.github.com/**', (route) =>
    route.fulfill({ status: 404, contentType: 'application/json', body: '{}' }),
  );
  await page.goto(path);
  await page.evaluate(() => document.fonts.ready);
  return errors;
}

/**
 * Starlight's search button shows its shortcut, "Ctrl K", beside the label,
 * and axe counts that as label text missing from the button's name. The
 * label itself, "Search the docs", is the name, and the shortcut is given
 * by `aria-keyshortcuts`, which is what WCAG 2.5.3 asks for; this one
 * finding on this one element is therefore not a failure.
 */
function isSearchShortcut(id: string, target: string): boolean {
  return id === 'label-content-name-mismatch' && target === 'button[data-open-modal=""]';
}

/** The WCAG 2.1 A and AA violations on the page, as `rule: element`. */
async function violations(page: Page): Promise<string[]> {
  // Expressive Code makes code blocks that overflow focusable, so they can
  // be scrolled with the keyboard, but only once the page is idle.
  await expect
    .poll(() =>
      page.$$eval('.expressive-code pre', (blocks) =>
        blocks.every((block) => block.scrollWidth <= block.clientWidth || block.tabIndex === 0),
      ),
    )
    .toBe(true);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return results.violations.flatMap(({ id, nodes }) =>
    nodes
      .map((node) => node.target.join(' '))
      .filter((target) => !isSearchShortcut(id, target))
      .map((target) => `${id}: ${target}`),
  );
}

for (const { name, path } of PAGES) {
  test.describe(name, () => {
    test('has no accessibility violations', async ({ page }) => {
      await open(page, path);
      expect(await violations(page)).toEqual([]);
    });

    test('fits the screen and logs no errors', async ({ page }) => {
      const errors = await open(page, path);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBe(0);
      expect(errors).toEqual([]);
    });
  });
}

test.describe('docs theme', () => {
  test('follows the reader’s choice and keeps it', async ({ page }) => {
    await open(page, `${BASE}docs/`);
    const select = page.locator('starlight-theme-select select').filter({ visible: true });
    // On a phone the picker lives in the menu.
    if ((await select.count()) === 0) {
      await page.getByRole('button', { name: 'Menu' }).click();
    }
    await select.first().selectOption('light');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

  test('is accessible in light mode too', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('starlight-theme', 'light');
    });
    await open(page, `${BASE}docs/keyboard-shortcuts/`);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    expect(await violations(page)).toEqual([]);
  });
});

test.describe('landing page', () => {
  test('links only to pages and anchors that exist', async ({ page, request }) => {
    await open(page, BASE);
    const links = await page.$$eval('a[href]', (anchors) =>
      anchors.map((anchor) => (anchor as HTMLAnchorElement).href),
    );
    const origin = new URL(page.url()).origin;
    const internal = [...new Set(links.filter((link) => link.startsWith(origin)))];
    expect(internal.length).toBeGreaterThan(5);

    for (const link of internal) {
      const url = new URL(link);
      const response = await request.get(url.pathname);
      expect(response.status(), link).toBe(200);
      if (url.hash) {
        const id = decodeURIComponent(url.hash.slice(1));
        const html = await response.text();
        expect(html.includes(`id="${id}"`), `${link} has no #${id}`).toBe(true);
      }
    }
  });

  test('offers to build from source while there is no release', async ({ page }) => {
    await open(page, BASE);
    await expect(page.getByRole('link', { name: 'Build it from source' }).first()).toHaveAttribute(
      'href',
      `${BASE}docs/install/#build-from-source`,
    );
  });

  test('has a social preview card that exists', async ({ page, request }) => {
    await open(page, BASE);
    const image = await page.locator('meta[property="og:image"]').getAttribute('content');
    expect(image).toBeTruthy();
    const response = await request.get(new URL(image ?? '').pathname);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toBe('image/png');
  });
});
