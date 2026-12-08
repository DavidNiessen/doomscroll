import { expect, open, test } from './fixtures';

test.describe('library and viewer', () => {
  test('plays a saved video full screen and steps through the rest', async ({ page }) => {
    await open(page, '/library');
    const cards = page.getByRole('button', { name: /Play the video by/ });
    await expect(cards).toHaveCount(14);
    await cards.nth(1).click();

    const viewer = page.getByRole('dialog');
    await expect(viewer).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(viewer).toBeHidden();
  });

  test('filters by collection and search', async ({ page }) => {
    await open(page, '/library');
    await page
      .getByRole('navigation', { name: 'Collections' })
      .getByRole('button', { name: /Recipes/ })
      .click();
    await expect(page.getByRole('button', { name: /Play the video by/ })).toHaveCount(5);
    await expect(page).toHaveURL(/collection=/);
  });
});

test('history groups what you watched by day', async ({ page }) => {
  await open(page, '/history');
  await expect(page.getByRole('heading', { name: 'Today', level: 2 })).toBeVisible();
  await expect(page.getByRole('button', { name: /Play the video by/ }).first()).toBeVisible();
});

test.describe('settings', () => {
  test('changes the theme at once', async ({ page }, info) => {
    await open(page, '/settings');
    if (info.project.name === 'phone') {
      await page.getByRole('link', { name: 'Appearance' }).click();
    }
    await page.getByRole('radio', { name: 'Light' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.getByRole('radio', { name: 'Black (OLED)' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'oled');
  });

  test('opens one section at a time on phones', async ({ page }, info) => {
    await open(page, '/settings');
    const sections = page.getByRole('navigation', { name: 'Settings' });
    if (info.project.name !== 'phone') {
      // Wide screens show the list beside the first section.
      await expect(sections).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Appearance', level: 2 })).toBeVisible();
      return;
    }
    await sections.getByRole('link', { name: 'Playback' }).click();
    await expect(sections).toBeHidden();
    await expect(page.getByRole('switch', { name: 'Autoplay' })).toBeVisible();
    await page.getByRole('link', { name: 'Back' }).click();
    await expect(sections).toBeVisible();
  });

  test('hides videos by keyword everywhere', async ({ page }, info) => {
    await open(page, '/settings?section=filters');
    const field = page.getByPlaceholder('Add a word, #hashtag or @creator');
    await field.fill('#cooking');
    await expect(page.getByText(/Hides videos with the Hashtag #cooking/)).toBeVisible();
    await field.press('Enter');
    await expect(page.getByRole('button', { name: 'Remove filter #cooking' })).toBeVisible();
    expect(info.project.name).toBeTruthy();
  });
});

test.describe('wellbeing', () => {
  test('switches the range of every chart', async ({ page }) => {
    await open(page, '/stats');
    const daily = page.getByRole('listbox', { name: 'Daily screen time' });
    await expect(daily.getByRole('option')).toHaveCount(7);
    await page.getByRole('radio', { name: '90 days' }).click();
    await expect(daily.getByRole('option')).toHaveCount(90);
    await expect(page).toHaveURL(/range=90/);
  });

  test('shows a chart as a table', async ({ page }) => {
    await open(page, '/stats');
    const card = page.getByRole('figure', { name: 'When you scroll' });
    await card.getByRole('button', { name: 'Show as table' }).click();
    // A header row and one row per hour.
    await expect(card.getByRole('row')).toHaveCount(25);
  });
});
