import { useEffect, useImperativeHandle, useRef, useState } from 'react';

import { INITIAL_PLAYBACK, type MediaProps, type PlaybackState } from './types';

/**
 * A short video from the media proxy. Variants are tried in order; the
 * backend lists the most compatible encoding first and a fallback second.
 */
export function VideoMedia({
  item,
  shouldPlay,
  muted,
  volume,
  rate,
  loop,
  onState,
  onEnded,
  onAutoplayBlocked,
  handleRef,
}: MediaProps) {
  const variants = item.media.kind === 'video' ? item.media.variants : [];
  const [variant, setVariant] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const ref = useRef<HTMLVideoElement>(null);
  const state = useRef<PlaybackState>(INITIAL_PLAYBACK);
  const src = variants[variant]?.url;

  const report = (change: Partial<PlaybackState>) => {
    state.current = { ...state.current, ...change };
    onState(state.current);
  };

  useImperativeHandle(handleRef, () => ({
    time: () => ref.current?.currentTime ?? 0,
    seek: (seconds) => {
      const video = ref.current;
      if (!video) return;
      const duration = Number.isFinite(video.duration) ? video.duration : seconds;
      video.currentTime = Math.min(Math.max(0, seconds), Math.max(0, duration - 0.05));
      report({ current: video.currentTime, ended: false });
    },
    retry: () => {
      setVariant(0);
      setAttempt((value) => value + 1);
      report({ failure: null, ended: false });
    },
  }));

  useEffect(() => {
    const video = ref.current;
    if (!video || !src) return;
    if (!shouldPlay) {
      video.pause();
      return;
    }
    video.play().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'NotAllowedError' && !video.muted) {
        // The webview refused sound without a user gesture: play muted.
        video.muted = true;
        onAutoplayBlocked();
        video.play().catch(() => undefined);
      }
    });
    // `attempt` reloads the element; play again afterwards.
  }, [shouldPlay, src, attempt, onAutoplayBlocked]);

  useEffect(() => {
    if (ref.current) ref.current.muted = muted;
  }, [muted]);

  useEffect(() => {
    if (ref.current) ref.current.volume = volume;
  }, [volume]);

  useEffect(() => {
    if (ref.current) ref.current.playbackRate = rate;
  }, [rate]);

  if (!src) {
    return null;
  }

  return (
    // Providers do not offer caption tracks for these clips.
    // eslint-disable-next-line jsx-a11y/media-has-caption
    <video
      key={`${src}#${String(attempt)}`}
      ref={ref}
      src={src}
      poster={item.thumbnail?.url}
      className="absolute inset-0 size-full object-contain"
      playsInline
      loop={loop}
      muted={muted}
      preload="auto"
      disablePictureInPicture
      disableRemotePlayback
      onLoadedMetadata={(event) => {
        const video = event.currentTarget;
        video.playbackRate = rate;
        video.volume = volume;
        report({ duration: Number.isFinite(video.duration) ? video.duration : 0 });
      }}
      onPlaying={() => {
        report({ playing: true, buffering: false, ended: false });
      }}
      onPause={() => {
        report({ playing: false });
      }}
      onWaiting={() => {
        report({ buffering: true });
      }}
      onTimeUpdate={(event) => {
        report({ current: event.currentTarget.currentTime });
      }}
      onEnded={() => {
        report({ playing: false, ended: true });
        onEnded();
      }}
      onError={() => {
        if (variant + 1 < variants.length) setVariant(variant + 1);
        else report({ failure: 'unplayable', playing: false, buffering: false });
      }}
    />
  );
}
