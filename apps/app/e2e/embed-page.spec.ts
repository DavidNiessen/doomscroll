import { expect, type Page, test } from '@playwright/test';

/**
 * The embed page (embed/index.html), framed by a stand-in for the app on
 * another origin, with a scripted fake of YouTube's IFrame Player API in
 * place of the real one: these tests check the page's own work, not
 * YouTube's. The page has no layout to speak of, so one screen size is
 * enough.
 */
test.skip(({ isMobile }) => isMobile, 'the page is the same at every size');

/**
 * The page under test, served under another name than the stand-in app:
 * a different origin, but still a local one, since Chromium will not
 * let a page frame a local server across that line.
 */
function embedUrl(query: string): string {
  const url = new URL(`/embed/${query}`, test.info().project.use.baseURL);
  url.hostname = '127.0.0.1';
  return url.href;
}

/** Stands in for `https://www.youtube.com/iframe_api`. */
const FAKE_API = `
  window.YT = {
    Player: class {
      constructor(element, options) {
        this.options = options;
        this.time = 0;
        window.fakePlayer = this;
        element.dataset.videoId = options.videoId;
        element.dataset.host = options.host;
        element.dataset.mute = String(options.playerVars.mute);
        setTimeout(() => options.events.onReady({ target: this }), 0);
      }
      playVideo() { this.options.events.onStateChange({ data: 1 }); }
      pauseVideo() { this.options.events.onStateChange({ data: 2 }); }
      seekTo(seconds) { this.time = seconds; }
      mute() { document.body.dataset.muted = 'true'; }
      unMute() { document.body.dataset.muted = 'false'; }
      setVolume(volume) { document.body.dataset.volume = String(volume); }
      setPlaybackRate(rate) { document.body.dataset.rate = String(rate); }
      getCurrentTime() { return this.time; }
      getDuration() { return 30; }
    },
  };
  window.onYouTubeIframeAPIReady();
`;

interface AppWindow {
  received: { origin: string; message: unknown }[];
  send: (message: object) => void;
}

/**
 * Plays the app: frames the embed page, says hello once it loaded, and
 * keeps everything it hears from it. Runs on the test server's own copy
 * of the page, so the stand-in app has a real, local origin of its own.
 */
async function openEmbed(page: Page, query: string, api: 'fake' | 'unreachable' = 'fake') {
  await page.route('https://www.youtube.com/iframe_api', (route) =>
    api === 'fake'
      ? route.fulfill({ contentType: 'text/javascript', body: FAKE_API })
      : route.abort('connectionrefused'),
  );
  await page.goto('/embed/');
  const src = embedUrl(query);
  await page.evaluate((src) => {
    const app = window as unknown as AppWindow & Window;
    document.body.replaceChildren();
    const frame = document.createElement('iframe');
    app.received = [];
    app.send = (message) => {
      frame.contentWindow?.postMessage({ channel: 'doomscroll-embed', version: 1, message }, '*');
    };
    window.addEventListener('message', (event) => {
      if (event.source !== frame.contentWindow) return;
      const data = event.data as { message: unknown };
      app.received.push({ origin: event.origin, message: data.message });
    });
    frame.addEventListener('load', () => {
      app.send({ type: 'hello' });
    });
    frame.id = 'embed';
    frame.src = src;
    document.body.append(frame);
  }, src);
  return new URL(src).origin;
}

function received(page: Page) {
  return page.evaluate(() => (window as unknown as AppWindow).received);
}

async function messages(page: Page) {
  return (await received(page)).map((entry) => entry.message);
}

function send(page: Page, message: object) {
  return page.evaluate((message) => {
    (window as unknown as AppWindow).send(message);
  }, message);
}

test('answers hello with ready, from its own origin', async ({ page }) => {
  const origin = await openEmbed(page, '?v=dQw4w9WgXcQ&muted=1');
  await expect.poll(() => messages(page)).toContainEqual({ type: 'ready', duration: 30 });
  expect((await received(page)).every((entry) => entry.origin === origin)).toBe(true);

  const player = page.frameLocator('#embed').locator('#player');
  await expect(player).toHaveAttribute('data-video-id', 'dQw4w9WgXcQ');
  await expect(player).toHaveAttribute('data-host', 'https://www.youtube-nocookie.com');
  await expect(player).toHaveAttribute('data-mute', '1');
});

test('plays, reports time and pauses on command', async ({ page }) => {
  await openEmbed(page, '?v=dQw4w9WgXcQ&muted=1');
  await expect.poll(() => messages(page)).toContainEqual({ type: 'ready', duration: 30 });

  await send(page, { type: 'mute', muted: false });
  await send(page, { type: 'volume', volume: 0.4 });
  await send(page, { type: 'rate', rate: 2 });
  await send(page, { type: 'play' });
  await expect.poll(() => messages(page)).toContainEqual({ type: 'state', state: 'playing' });
  await expect
    .poll(() => messages(page))
    .toContainEqual({ type: 'time', current: 0, duration: 30 });

  const body = page.frameLocator('#embed').locator('body');
  await expect(body).toHaveAttribute('data-muted', 'false');
  await expect(body).toHaveAttribute('data-volume', '40');
  await expect(body).toHaveAttribute('data-rate', '2');

  await send(page, { type: 'seek', seconds: 12 });
  await send(page, { type: 'pause' });
  await expect.poll(() => messages(page)).toContainEqual({ type: 'state', state: 'paused' });
  await expect
    .poll(() => messages(page))
    .toContainEqual({ type: 'time', current: 12, duration: 30 });
});

test('reports that it cannot play without a valid video id', async ({ page }) => {
  await openEmbed(page, '?v=nope');
  await expect.poll(() => messages(page)).toEqual([{ type: 'error', code: -1 }]);
});

test('reports that it cannot play when YouTube does not load', async ({ page }) => {
  await openEmbed(page, '?v=dQw4w9WgXcQ', 'unreachable');
  await expect.poll(() => messages(page)).toContainEqual({ type: 'error', code: -1 });
});

test('explains itself and loads nothing when opened directly', async ({ page }) => {
  let loadedYouTube = false;
  await page.route('https://www.youtube.com/**', (route) => {
    loadedYouTube = true;
    return route.abort();
  });
  await page.goto('/embed/?v=dQw4w9WgXcQ');
  await expect(page.getByRole('heading', { name: 'Nothing to see here' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Doomscroll' })).toHaveAttribute(
    'href',
    'https://davidniessen.github.io/doomscroll/',
  );
  expect(loadedYouTube).toBe(false);
});
