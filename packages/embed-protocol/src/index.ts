/**
 * The app plays YouTube Shorts through a small embed page hosted with the
 * project website (`apps/web/src/pages/embed.astro`). The page wraps the
 * official YouTube IFrame Player API and talks to the app with
 * `postMessage`, so the app drives playback with its own controls.
 *
 * Every message is an envelope tagged with {@link CHANNEL} and the protocol
 * version. Receivers must ignore anything that does not parse.
 */

export const CHANNEL = 'doomscroll-embed';
export const VERSION = 1;

/** App → embed page. */
export type EmbedCommand =
  /** Asks the page to (re)send `ready` once its player is ready. */
  | { type: 'hello' }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'seek'; seconds: number }
  | { type: 'mute'; muted: boolean }
  /** 0–1. */
  | { type: 'volume'; volume: number }
  | { type: 'rate'; rate: number }
  | { type: 'loop'; loop: boolean };

export type EmbedPlayback = 'playing' | 'paused' | 'buffering' | 'ended';

/** Embed page → app. */
export type EmbedEvent =
  | { type: 'ready'; duration: number }
  | { type: 'state'; state: EmbedPlayback }
  /** Sent a few times per second while playing, in seconds. */
  | { type: 'time'; current: number; duration: number }
  /**
   * A YouTube player error code (2, 5, 100, 101, 150, ...), or
   * {@link PLAYER_UNAVAILABLE}.
   */
  | { type: 'error'; code: number };

/**
 * The error code the page sends when there is no YouTube player at all:
 * the player script did not load, or the page was opened without a valid
 * video id. YouTube's own codes are all positive.
 */
export const PLAYER_UNAVAILABLE = -1;

export interface Envelope<T> {
  channel: typeof CHANNEL;
  version: number;
  message: T;
}

export function wrap<T extends EmbedCommand | EmbedEvent>(message: T): Envelope<T> {
  return { channel: CHANNEL, version: VERSION, message };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function unwrap(data: unknown): Record<string, unknown> | null {
  if (!isRecord(data) || data.channel !== CHANNEL || data.version !== VERSION) return null;
  return isRecord(data.message) ? data.message : null;
}

const PLAYBACK: readonly string[] = ['playing', 'paused', 'buffering', 'ended'];

/** The event in a received message, or `null` if it is not a valid one. */
export function parseEvent(data: unknown): EmbedEvent | null {
  const message = unwrap(data);
  if (!message) return null;
  switch (message.type) {
    case 'ready':
      return isFiniteNumber(message.duration)
        ? { type: 'ready', duration: message.duration }
        : null;
    case 'state':
      return typeof message.state === 'string' && PLAYBACK.includes(message.state)
        ? { type: 'state', state: message.state as EmbedPlayback }
        : null;
    case 'time':
      return isFiniteNumber(message.current) && isFiniteNumber(message.duration)
        ? { type: 'time', current: message.current, duration: message.duration }
        : null;
    case 'error':
      return isFiniteNumber(message.code) ? { type: 'error', code: message.code } : null;
    default:
      return null;
  }
}

/** The command in a received message, or `null` if it is not a valid one. */
export function parseCommand(data: unknown): EmbedCommand | null {
  const message = unwrap(data);
  if (!message) return null;
  switch (message.type) {
    case 'hello':
    case 'play':
    case 'pause':
      return { type: message.type };
    case 'seek':
      return isFiniteNumber(message.seconds) ? { type: 'seek', seconds: message.seconds } : null;
    case 'mute':
      return typeof message.muted === 'boolean' ? { type: 'mute', muted: message.muted } : null;
    case 'volume':
      return isFiniteNumber(message.volume)
        ? { type: 'volume', volume: Math.min(1, Math.max(0, message.volume)) }
        : null;
    case 'rate':
      return isFiniteNumber(message.rate) && message.rate > 0
        ? { type: 'rate', rate: message.rate }
        : null;
    case 'loop':
      return typeof message.loop === 'boolean' ? { type: 'loop', loop: message.loop } : null;
    default:
      return null;
  }
}

/** Query parameters of the embed page. */
export interface EmbedParams {
  videoId: string;
  /** Start muted; browsers block unmuted autoplay in iframes otherwise. */
  muted: boolean;
}

/** YouTube video ids are 11 characters of [A-Za-z0-9_-]. */
export function isVideoId(value: string): boolean {
  return /^[\w-]{11}$/.test(value);
}

export function embedUrl(base: string, { videoId, muted }: EmbedParams): string {
  const url = new URL(base);
  url.searchParams.set('v', videoId);
  if (muted) url.searchParams.set('muted', '1');
  return url.toString();
}
