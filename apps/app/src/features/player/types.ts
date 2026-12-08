import type { RefObject } from 'react';

import type { FeedItem } from '@/lib/bindings/FeedItem';

/** What the overlay shows about the media under it. */
export interface PlaybackState {
  playing: boolean;
  buffering: boolean;
  /** Seconds. */
  current: number;
  /** Seconds; 0 while unknown. */
  duration: number;
  ended: boolean;
  /** Why the media does not play, if it cannot. */
  failure: PlaybackFailure | null;
}

/**
 * `unplayable`: the provider will not play it (gone, expired, unsupported).
 * `noPlayer`: the provider's player never loaded (YouTube's embed page).
 */
export type PlaybackFailure = 'unplayable' | 'noPlayer';

export const INITIAL_PLAYBACK: PlaybackState = {
  playing: false,
  buffering: false,
  current: 0,
  duration: 0,
  ended: false,
  failure: null,
};

/** Imperative controls a media implementation exposes to the overlay and shortcuts. */
export interface MediaHandle {
  /** The playback position in seconds. */
  time: () => number;
  seek: (seconds: number) => void;
  /** Starts over after a failure, e.g. when a link expired. */
  retry: () => void;
}

/** Props shared by the video, image and embed players. */
export interface MediaProps {
  item: FeedItem;
  /** Play now. When false the media stays loaded but paused. */
  shouldPlay: boolean;
  muted: boolean;
  /** 0–1. */
  volume: number;
  rate: number;
  loop: boolean;
  onState: (state: PlaybackState) => void;
  onEnded: () => void;
  /** Audio could not start unmuted; the player continues muted. */
  onAutoplayBlocked: () => void;
  handleRef: RefObject<MediaHandle | null>;
}
