/**
 * Draws the social preview card, `public/og.png` (1200 × 630), with the
 * site's own tokens and fonts, so it changes with them instead of being a
 * hand-made picture nobody can update. Run it after changing the brand:
 *
 *   pnpm --filter web og
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

const WIDTH = 1200;
const HEIGHT = 630;

async function text(specifier: string): Promise<string> {
  return readFile(fileURLToPath(import.meta.resolve(specifier)), 'utf8');
}

async function dataUrl(specifier: string, type: string): Promise<string> {
  const bytes = await readFile(fileURLToPath(import.meta.resolve(specifier)));
  return `data:${type};base64,${bytes.toString('base64')}`;
}

/** Four feeds, as on the landing page: gradients stand in for videos. */
const FEEDS = [
  { label: 'TikTok · For You', dot: 'tiktok', colors: ['#00e5ff', '#0a3d91'], offset: 40 },
  { label: 'TikTok · #cooking', dot: 'tiktok', colors: ['#ff9a3d', '#b4161b'], offset: 0 },
  { label: 'YouTube · Shorts', dot: 'youtube', colors: ['#2ec4b6', '#1a1a2e'], offset: 70 },
  { label: 'Instagram · Reels', dot: 'instagram', colors: ['#ff8fab', '#6a0572'], offset: 20 },
];

async function html(): Promise<string> {
  const [tokens, inter, grotesk, logo] = await Promise.all([
    text('@doomscroll/tokens/tokens.css'),
    dataUrl('@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', 'font/woff2'),
    dataUrl(
      '@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2',
      'font/woff2',
    ),
    dataUrl('../public/favicon.svg', 'image/svg+xml'),
  ]);

  const feeds = FEEDS.map(
    (feed, index) => `
      <div class="feed${index === 1 ? ' focused' : ''}" style="margin-top: ${feed.offset}px;
        background: linear-gradient(160deg, ${feed.colors[0]}, ${feed.colors[1]})">
        <span class="chip"><i style="background: var(--ds-provider-${feed.dot})"></i>${feed.label}</span>
      </div>`,
  ).join('');

  return `<!doctype html>
<html data-theme="dark">
<head>
<style>
${tokens}
@font-face { font-family: 'Inter Variable'; font-weight: 100 900; src: url(${inter}) format('woff2'); }
@font-face { font-family: 'Space Grotesk Variable'; font-weight: 300 700; src: url(${grotesk}) format('woff2'); }
* { box-sizing: border-box; margin: 0; }
body {
  width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; position: relative;
  background: var(--ds-bg); color: var(--ds-fg); font-family: var(--ds-font-sans);
}
.glow {
  position: absolute; left: -160px; top: -220px; width: 760px; height: 520px;
  border-radius: 50%; background: color-mix(in oklch, var(--ds-accent) 16%, transparent);
  filter: blur(90px);
}
.copy { position: absolute; left: 72px; top: 72px; width: 560px; }
.brand { display: flex; align-items: center; gap: 16px; font: 600 30px var(--ds-font-display); }
.brand img { width: 56px; height: 56px; }
h1 {
  margin-top: 88px; font: 700 76px/1 var(--ds-font-display); letter-spacing: -0.03em;
}
h1 span { color: var(--ds-accent); }
p { margin-top: 28px; font-size: 26px; line-height: 1.4; color: var(--ds-fg-muted); }
.board {
  position: absolute; left: 680px; top: 56px; display: flex; gap: 14px;
  transform: rotate(-4deg);
}
.feed {
  position: relative; width: 150px; height: 470px; border-radius: 18px; padding: 10px;
  box-shadow: 0 30px 60px -20px rgb(0 0 0 / 0.7);
}
.feed::after {
  content: ''; position: absolute; inset: 0; border-radius: inherit;
  background: linear-gradient(to top, rgb(0 0 0 / 0.6), transparent 40%, rgb(0 0 0 / 0.25));
}
.focused { outline: 4px solid var(--ds-accent); outline-offset: 3px; }
.chip {
  position: relative; z-index: 1; display: inline-flex; align-items: center; gap: 6px;
  max-width: 100%; padding: 5px 9px; border-radius: 999px; background: rgb(0 0 0 / 0.45);
  color: white; font-size: 12px; white-space: nowrap; overflow: hidden;
}
.chip i { width: 7px; height: 7px; flex: none; border-radius: 50%; }
</style>
</head>
<body>
  <div class="glow"></div>
  <div class="copy">
    <div class="brand"><img src="${logo}" alt="">Doomscroll</div>
    <h1>All your feeds. <span>One screen.</span></h1>
    <p>TikTok, Instagram Reels and YouTube Shorts side by side. Free and open source.</p>
  </div>
  <div class="board">${feeds}</div>
</body>
</html>`;
}

const browser = await chromium.launch(
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : {},
);
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
  await page.setContent(await html());
  await page.evaluate(() => document.fonts.ready);
  const path = fileURLToPath(new URL('../public/og.png', import.meta.url));
  await page.screenshot({ path });
  console.warn(`Wrote ${path}`);
} finally {
  await browser.close();
}
