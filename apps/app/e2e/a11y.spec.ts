import AxeBuilder from '@axe-core/playwright';

import { expect, open, test } from './fixtures';

const PAGES = [
  { name: 'board', route: '/' },
  { name: 'library', route: '/library' },
  { name: 'history', route: '/history' },
  { name: 'wellbeing', route: '/stats' },
  { name: 'settings', route: '/settings' },
  { name: 'keyboard settings', route: '/settings?section=shortcuts' },
] as const;

for (const { name, route } of PAGES) {
  test(`the ${name} page has no detectable accessibility problems`, async ({ page }) => {
    await open(page, route);
    await expect(page.locator('main')).toBeVisible();
    await page.waitForLoadState('networkidle');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      // Videos and their posters are decorative stand-ins in the mock.
      .exclude('video')
      .analyze();
    expect(
      results.violations.map((violation) => ({
        rule: violation.id,
        impact: violation.impact,
        targets: violation.nodes.slice(0, 3).map((node) => node.target.join(' ')),
      })),
    ).toEqual([]);
  });
}
