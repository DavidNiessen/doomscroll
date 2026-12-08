import type { Page } from '@playwright/test';

/**
 * Stands in for `https://www.youtube.com/iframe_api`: a scripted player
 * that answers at once and leaves what it was told on the page, so tests
 * check the app's and the embed page's work, not YouTube's. `$LOADED` is
 * what it does once it has the video.
 */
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
        setTimeout(() => $LOADED, 0);
      }
      playVideo() {
        document.body.dataset.state = 'playing';
        this.options.events.onStateChange({ data: 1 });
      }
      pauseVideo() {
        document.body.dataset.state = 'paused';
        this.options.events.onStateChange({ data: 2 });
      }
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

const LOADED = {
  // Ready to play.
  fake: 'options.events.onReady({ target: this })',
  // YouTube's "the owner does not allow embedding".
  unplayable: 'options.events.onError({ data: 150 })',
};

/**
 * Answers every load of YouTube's player script on `page`, in every frame:
 * with the fake player, one that will not play the video, or as if YouTube
 * were unreachable.
 */
export async function fakeYouTube(
  page: Page,
  api: 'fake' | 'unplayable' | 'unreachable' = 'fake',
): Promise<void> {
  await page.route('https://www.youtube.com/iframe_api', (route) =>
    api === 'unreachable'
      ? route.abort('connectionrefused')
      : route.fulfill({
          contentType: 'text/javascript',
          body: FAKE_API.replace('$LOADED', LOADED[api]),
        }),
  );
}
