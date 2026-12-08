import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/components/ui/cn';
import { clock } from '@/lib/format';

/** A thin progress line that grows into a scrubber on hover or touch. */
export function ProgressBar({
  current,
  duration,
  onSeek,
}: {
  current: number;
  duration: number;
  onSeek: (seconds: number) => void;
}) {
  const { t } = useTranslation();
  const track = useRef<HTMLDivElement>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const shown = scrub ?? current;
  const fraction = duration > 0 ? Math.min(1, shown / duration) : 0;

  const at = (clientX: number) => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * duration;
  };

  if (duration <= 0) return null;

  return (
    <div
      ref={track}
      role="slider"
      tabIndex={0}
      aria-label={t('item.progress')}
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(shown)}
      aria-valuetext={`${clock(shown)} / ${clock(duration)}`}
      className="group/progress absolute inset-x-0 bottom-0 z-20 flex h-4 cursor-pointer touch-none items-end outline-none"
      onClick={(event) => {
        event.stopPropagation();
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        setScrub(at(event.clientX));
      }}
      onPointerMove={(event) => {
        if (scrub !== null) setScrub(at(event.clientX));
      }}
      onPointerUp={(event) => {
        if (scrub === null) return;
        onSeek(at(event.clientX));
        setScrub(null);
      }}
      onPointerCancel={() => {
        setScrub(null);
      }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 5 : 1;
        if (event.key === 'ArrowLeft') onSeek(Math.max(0, current - step));
        else if (event.key === 'ArrowRight') onSeek(Math.min(duration, current + step));
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <div
        className={cn(
          'relative h-0.5 w-full bg-white/25 transition-[height] group-hover/progress:h-1.5 group-focus-visible/progress:h-1.5',
          scrub !== null && 'h-1.5',
        )}
      >
        <div
          className={cn(
            'bg-accent absolute inset-y-0 left-0',
            scrub === null && 'transition-[width] duration-300 ease-linear',
          )}
          style={{ width: `${String(fraction * 100)}%` }}
        />
      </div>
      {scrub !== null && (
        <span className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded bg-black/70 px-2 py-0.5 font-mono text-xs text-white tabular-nums">
          {clock(scrub)} / {clock(duration)}
        </span>
      )}
    </div>
  );
}
