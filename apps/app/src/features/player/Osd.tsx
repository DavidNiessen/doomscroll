import {
  Focus,
  Gauge,
  Headphones,
  Lock,
  LockOpen,
  Pause,
  Play,
  Repeat,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { type OsdIcon, useOsd } from '@/stores/osd';

/** How long a notice stays. */
const SHOW_MS = 1200;

const ICONS: Record<OsdIcon, typeof Volume2> = {
  volume: Volume2,
  muted: VolumeX,
  speed: Gauge,
  repeat: Repeat,
  lock: Lock,
  unlock: LockOpen,
  listen: Headphones,
  spotlight: Focus,
  pause: Pause,
  play: Play,
};

/** The notice of keyboard commands over one feed (or the viewer). */
export function Osd({ target }: { target: string }) {
  const { t } = useTranslation();
  const message = useOsd((state) => (state.message?.target === target ? state.message : null));
  const clear = useOsd((state) => state.clear);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => {
      clear(message.serial);
    }, SHOW_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [message, clear]);

  const Icon = message ? ICONS[message.icon] : null;
  return (
    <div
      role="status"
      className="pointer-events-none absolute inset-x-0 top-3 z-30 flex justify-center px-3"
    >
      {message && Icon && (
        <span
          key={message.serial}
          className="animate-fade-in flex max-w-full items-center gap-2 rounded-full bg-black/70 px-3.5 py-1.5 text-sm font-medium text-white shadow-lg backdrop-blur"
        >
          <Icon className="size-4 shrink-0" aria-hidden />
          <span className="truncate">
            {t(`osd.${message.text}`, { value: 0, rate: '', ...message.values })}
          </span>
        </span>
      )}
    </div>
  );
}
