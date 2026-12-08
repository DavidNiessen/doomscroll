import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/components/ui/cn';

import { INITIAL_PLAYBACK, type MediaProps, type PlaybackState } from './types';

/** How long each photo of a carousel is shown while playing. */
export const IMAGE_SECONDS = 4;
const TICK_MS = 250;

/** A photo carousel that advances on its own while playing, with optional audio. */
export function ImageMedia({
  item,
  shouldPlay,
  muted,
  volume,
  loop,
  onState,
  onEnded,
  onAutoplayBlocked,
  handleRef,
}: MediaProps) {
  const { t } = useTranslation();
  const images = item.media.kind === 'images' ? item.media.images : [];
  const audio = item.media.kind === 'images' ? item.media.audio : undefined;
  const duration = images.length * IMAGE_SECONDS;
  const [elapsed, setElapsed] = useState(0);
  const audioRef = useRef<HTMLAudioElement>(null);
  const state = useRef<PlaybackState>({ ...INITIAL_PLAYBACK, duration });
  const index = Math.min(images.length - 1, Math.floor(elapsed / IMAGE_SECONDS));

  const report = (change: Partial<PlaybackState>) => {
    state.current = { ...state.current, ...change };
    onState(state.current);
  };

  useImperativeHandle(handleRef, () => ({
    time: () => state.current.current,
    seek: (seconds) => {
      setElapsed(Math.min(Math.max(0, seconds), duration - 0.01));
    },
    retry: () => {
      setElapsed(0);
    },
  }));

  useEffect(() => {
    report({ playing: shouldPlay, duration });
    if (!shouldPlay) return;
    const timer = window.setInterval(() => {
      setElapsed((value) => {
        const next = value + TICK_MS / 1000;
        if (next < duration) return next;
        return loop ? 0 : duration;
      });
    }, TICK_MS);
    return () => {
      window.clearInterval(timer);
    };
    // `report` is stable in effect: it only writes the ref and calls onState.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldPlay, duration, loop]);

  useEffect(() => {
    const ended = elapsed >= duration;
    report({ current: Math.min(elapsed, duration), ended });
    if (ended) onEnded();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elapsed, duration]);

  useEffect(() => {
    const element = audioRef.current;
    if (!element) return;
    element.muted = muted;
    element.volume = volume;
    if (shouldPlay) {
      element.play().catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'NotAllowedError') onAutoplayBlocked();
      });
    } else element.pause();
  }, [shouldPlay, muted, volume, onAutoplayBlocked]);

  const go = (target: number) => {
    setElapsed(Math.min(Math.max(0, target), images.length - 1) * IMAGE_SECONDS);
  };

  return (
    <div className="absolute inset-0">
      {images.map((image, position) => (
        <img
          key={image.url}
          src={image.url}
          alt={t('item.image', { index: position + 1, count: images.length })}
          draggable={false}
          className={cn(
            'absolute inset-0 size-full object-contain transition-opacity duration-300',
            position === index ? 'opacity-100' : 'opacity-0',
          )}
          loading={Math.abs(position - index) <= 1 ? 'eager' : 'lazy'}
        />
      ))}
      {images.length > 1 && (
        <>
          <button
            type="button"
            aria-label={t('common.back')}
            disabled={index === 0}
            onClick={(event) => {
              event.stopPropagation();
              go(index - 1);
            }}
            className="absolute top-1/2 left-2 z-10 grid size-9 -translate-y-1/2 place-items-center rounded-full bg-black/40 text-white backdrop-blur disabled:opacity-0"
          >
            <ChevronLeft className="size-5" />
          </button>
          <button
            type="button"
            aria-label={t('common.next')}
            disabled={index === images.length - 1}
            onClick={(event) => {
              event.stopPropagation();
              go(index + 1);
            }}
            className="absolute top-1/2 right-2 z-10 grid size-9 -translate-y-1/2 place-items-center rounded-full bg-black/40 text-white backdrop-blur disabled:opacity-0"
          >
            <ChevronRight className="size-5" />
          </button>
          <div className="absolute inset-x-0 top-3 z-10 flex justify-center gap-1" aria-hidden>
            {images.map((image, position) => (
              <span
                key={image.url}
                className={cn(
                  'h-1 rounded-full bg-white transition-all',
                  position === index ? 'w-4 opacity-100' : 'w-1.5 opacity-50',
                )}
              />
            ))}
          </div>
        </>
      )}
      {/* The provider's soundtrack for the slideshow; the visible controls are ours. */}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      {audio && <audio ref={audioRef} src={audio} loop preload="auto" />}
    </div>
  );
}
