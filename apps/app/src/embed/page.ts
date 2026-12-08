/**
 * The embed page: one YouTube player, driven by the Doomscroll app that
 * frames it. See `@doomscroll/embed-protocol` for the messages.
 */
import {
  type EmbedEvent,
  isVideoId,
  parseCommand,
  PLAYER_UNAVAILABLE,
  wrap,
} from '@doomscroll/embed-protocol';

import { EmbedController, type Player } from './controller';

/** The subset of the IFrame Player API this page uses. */
interface YouTubeApi {
  Player: new (
    element: HTMLElement,
    options: {
      host: string;
      videoId: string;
      width: string;
      height: string;
      playerVars: Record<string, string | number>;
      events: {
        onReady: (event: { target: Player }) => void;
        onStateChange: (event: { data: number }) => void;
        onError: (event: { data: number }) => void;
      };
    },
  ) => Player;
}

declare global {
  interface Window {
    YT?: YouTubeApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

/**
 * Where replies go: the origin the app wrote from. Apps on a custom
 * scheme (`tauri://localhost` on macOS and iOS) have an opaque origin,
 * which reads as "null" and can only be answered with "*"; the reply
 * still goes to the parent window only.
 */
export function replyTarget(origin: string): string {
  return origin === 'null' ? '*' : origin;
}

/** Reads the page's query; `null` when the video id is missing or invalid. */
export function readParams(search: string): { videoId: string; muted: boolean } | null {
  const params = new URLSearchParams(search);
  const videoId = params.get('v') ?? '';
  return isVideoId(videoId) ? { videoId, muted: params.get('muted') === '1' } : null;
}

function loadApi(onFail: () => void): Promise<YouTubeApi> {
  return new Promise((resolve) => {
    if (window.YT) {
      resolve(window.YT);
      return;
    }
    window.onYouTubeIframeAPIReady = () => {
      if (window.YT) resolve(window.YT);
      else onFail();
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.addEventListener('error', onFail);
    document.head.append(script);
  });
}

export function start(): void {
  const mount = document.getElementById('player');
  // Opened on its own, the page only explains itself (see embed/index.html).
  if (!mount || window.parent === window) return;

  let target: string | null = null;
  const send = (event: EmbedEvent) => {
    if (target !== null) window.parent.postMessage(wrap(event), target);
  };

  const params = readParams(window.location.search);
  const controller = new EmbedController(send, { muted: params?.muted ?? true });

  window.addEventListener('message', (event) => {
    // Only the app that frames this page may drive it.
    if (event.source !== window.parent) return;
    const command = parseCommand(event.data);
    if (!command) return;
    if (command.type === 'hello') target = replyTarget(event.origin);
    controller.command(command);
  });

  if (!params) {
    controller.fail(PLAYER_UNAVAILABLE);
    return;
  }

  const fail = () => {
    controller.fail(PLAYER_UNAVAILABLE);
  };
  void loadApi(fail).then((YT) => {
    new YT.Player(mount, {
      // No cookies until the video plays, and none for tracking.
      host: 'https://www.youtube-nocookie.com',
      videoId: params.videoId,
      width: '100%',
      height: '100%',
      playerVars: {
        autoplay: 0,
        controls: 0,
        disablekb: 1,
        enablejsapi: 1,
        fs: 0,
        iv_load_policy: 3,
        mute: params.muted ? 1 : 0,
        origin: window.location.origin,
        playsinline: 1,
        rel: 0,
      },
      events: {
        onReady: ({ target: player }) => {
          controller.attach(player);
        },
        onStateChange: ({ data }) => {
          controller.stateChange(data);
        },
        onError: ({ data }) => {
          controller.fail(data);
        },
      },
    });
  });
}
