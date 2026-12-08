import {
  type EmbedCommand,
  embedUrl,
  isVideoId,
  parseEvent,
  wrap,
} from '@doomscroll/embed-protocol';
import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from 'react';

import { type EmbedPage, useEmbedPage } from './embed';
import { INITIAL_PLAYBACK, type MediaProps, type PlaybackState } from './types';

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
      setReady(false);
      setAttempt((value) => value + 1);
      report({ ...INITIAL_PLAYBACK });
    },
  }));

  const onMessage = useEffectEvent((event: MessageEvent) => {
    if (event.origin !== page.origin || event.source !== frame.current?.contentWindow) return;
    const message = parseEvent(event.data);
    if (!message) return;
    switch (message.type) {
      case 'ready':
        setReady(true);
        report({ duration: message.duration });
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
        report({ failed: true, playing: false, buffering: false });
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
      className="pointer-events-none absolute inset-0 size-full border-0"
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
