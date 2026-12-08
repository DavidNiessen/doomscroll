import {
  type EmbedCommand,
  embedUrl,
  isVideoId,
  parseEvent,
  wrap,
} from '@doomscroll/embed-protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from 'react';

import { cn } from '@/components/ui/cn';
import { keys } from '@/lib/queries';

import { type EmbedPage, useEmbedPage } from './embed';
import { INITIAL_PLAYBACK, type MediaProps, type PlaybackState } from './types';

/**
 * How long the embed page may take to say it is ready, or that it cannot
 * play, before the player counts as not loaded. YouTube's player script
 * comes first, so this allows for a slow connection.
 */
export const PLAYER_TIMEOUT_MS = 15_000;

/**
 * A YouTube Short, played through the embed page the app serves itself
 * (see `src-tauri/src/embed.rs`). The page hides YouTube's own controls;
 * this component drives it with messages and the overlay above it
 * provides the controls. The iframe never receives pointer events.
 */
export function EmbedMedia(props: MediaProps) {
  const { media } = props.item;
  const videoId = media.kind === 'embed' ? media.videoId : '';
  const page = useEmbedPage().data;
  if (!page || !isVideoId(videoId)) return null;
  // A page on a new address starts over.
  return <EmbedFrame key={page.url} page={page} videoId={videoId} {...props} />;
}

function EmbedFrame({
  page,
  videoId,
  item,
  shouldPlay,
  muted,
  volume,
  rate,
  loop,
  onState,
  onEnded,
  handleRef,
}: MediaProps & { page: EmbedPage; videoId: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const state = useRef<PlaybackState>(INITIAL_PLAYBACK);
  // Whether the page said anything at all since it was (re)loaded.
  const answered = useRef(false);
  const queryClient = useQueryClient();

  const report = (change: Partial<PlaybackState>) => {
    state.current = { ...state.current, ...change };
    onState(state.current);
  };

  useImperativeHandle(handleRef, () => ({
    time: () => state.current.current,
    seek: (seconds) => {
      post(frame.current, page, { type: 'seek', seconds: Math.max(0, seconds) });
      report({ current: seconds, ended: false });
    },
    retry: () => {
      answered.current = false;
      setReady(false);
      setAttempt((value) => value + 1);
      report({ ...INITIAL_PLAYBACK });
      // The page may have moved to another port.
      void queryClient.invalidateQueries({ queryKey: keys.embedPage });
    },
  }));

  const onMessage = useEffectEvent((event: MessageEvent) => {
    if (event.origin !== page.origin || event.source !== frame.current?.contentWindow) return;
    const message = parseEvent(event.data);
    if (!message) return;
    switch (message.type) {
      case 'ready':
        answered.current = true;
        setReady(true);
        // Late, but there after all.
        report({ duration: message.duration, failure: null });
        break;
      case 'state':
        report({
          playing: message.state === 'playing',
          buffering: message.state === 'buffering',
          ended: message.state === 'ended',
        });
        if (message.state === 'ended') onEnded();
        break;
      case 'time':
        report({ current: message.current, duration: message.duration });
        break;
      case 'error':
        answered.current = true;
        report({ failure: 'unplayable', playing: false, buffering: false });
        break;
    }
  });

  useEffect(() => {
    const listener = (event: MessageEvent) => {
      onMessage(event);
    };
    window.addEventListener('message', listener);
    return () => {
      window.removeEventListener('message', listener);
    };
  }, []);

  // A page that never answers is not the embed page, or cannot reach
  // YouTube: say so rather than wait forever.
  const onSilence = useEffectEvent(() => {
    if (!answered.current) report({ failure: 'noPlayer', playing: false, buffering: false });
  });
  useEffect(() => {
    const timer = window.setTimeout(onSilence, PLAYER_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [attempt]);

  // Replay the full desired state whenever it changes or the page is (re)loaded.
  useEffect(() => {
    if (!ready) return;
    const target = frame.current;
    post(target, page, { type: 'mute', muted });
    post(target, page, { type: 'volume', volume });
    post(target, page, { type: 'rate', rate });
    post(target, page, { type: 'loop', loop });
    post(target, page, { type: shouldPlay ? 'play' : 'pause' });
  }, [ready, page, shouldPlay, muted, volume, rate, loop]);

  return (
    <iframe
      key={attempt}
      ref={frame}
      title={item.caption || item.author.displayName}
      src={embedUrl(page.url, { videoId, muted: true })}
      // Hidden until the page proves it is the player, so a page that is
      // not (an error page, say) is never shown.
      className={cn(
        'pointer-events-none absolute inset-0 size-full border-0',
        !ready && 'invisible',
      )}
      allow="autoplay; encrypted-media"
      referrerPolicy="strict-origin-when-cross-origin"
      sandbox="allow-scripts allow-same-origin allow-presentation"
      tabIndex={-1}
      onLoad={() => {
        // The page may have become ready before it could know we listen.
        post(frame.current, page, { type: 'hello' });
      }}
    />
  );
}

/** Sends `command` to the embed page in `frame`, and to no other. */
function post(frame: HTMLIFrameElement | null, page: EmbedPage, command: EmbedCommand): void {
  frame?.contentWindow?.postMessage(wrap(command), page.origin);
}
