import {
  type EmbedCommand,
  embedUrl,
  isVideoId,
  parseEvent,
  wrap,
} from '@doomscroll/embed-protocol';
import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from 'react';

import { EMBED_ORIGIN, EMBED_URL } from './embed';
import { INITIAL_PLAYBACK, type MediaProps, type PlaybackState } from './types';

/**
 * A YouTube Short, played through our embed page. The page hides
 * YouTube's own controls; this component drives it with messages and the
 * overlay above it provides the controls. The iframe never receives
 * pointer events.
 */
export function EmbedMedia({
  item,
  shouldPlay,
  muted,
  volume,
  rate,
  loop,
  onState,
  onEnded,
  handleRef,
}: MediaProps) {
  const videoId = item.media.kind === 'embed' ? item.media.videoId : '';
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const state = useRef<PlaybackState>(INITIAL_PLAYBACK);

  const report = (change: Partial<PlaybackState>) => {
    state.current = { ...state.current, ...change };
    onState(state.current);
  };

  const send = (command: EmbedCommand) => {
    frame.current?.contentWindow?.postMessage(wrap(command), EMBED_ORIGIN);
  };

  useImperativeHandle(handleRef, () => ({
    time: () => state.current.current,
    seek: (seconds) => {
      send({ type: 'seek', seconds: Math.max(0, seconds) });
      report({ current: seconds, ended: false });
    },
    retry: () => {
      setReady(false);
      setAttempt((value) => value + 1);
      report({ ...INITIAL_PLAYBACK });
    },
  }));

  const onMessage = useEffectEvent((event: MessageEvent) => {
    if (event.origin !== EMBED_ORIGIN || event.source !== frame.current?.contentWindow) return;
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
    send({ type: 'mute', muted });
    send({ type: 'volume', volume });
    send({ type: 'rate', rate });
    send({ type: 'loop', loop });
    send({ type: shouldPlay ? 'play' : 'pause' });
  }, [ready, shouldPlay, muted, volume, rate, loop]);

  if (!isVideoId(videoId)) return null;

  return (
    <iframe
      key={attempt}
      ref={frame}
      title={item.caption || item.author.displayName}
      src={embedUrl(EMBED_URL, { videoId, muted: true })}
      className="pointer-events-none absolute inset-0 size-full border-0"
      allow="autoplay; encrypted-media"
      referrerPolicy="strict-origin-when-cross-origin"
      sandbox="allow-scripts allow-same-origin allow-presentation"
      tabIndex={-1}
      onLoad={() => {
        // The page may have become ready before it could know we listen.
        send({ type: 'hello' });
      }}
    />
  );
}
