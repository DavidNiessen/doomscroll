import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { type Toast, useToasts } from '@/stores/toasts';

import { cn } from './cn';

function ToastView({ toast }: { toast: Toast }) {
  const { t } = useTranslation();
  const dismiss = useToasts((state) => state.dismiss);
  const timer = useRef<number | undefined>(undefined);

  const start = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      dismiss(toast.id);
    }, toast.duration);
  };
  const stop = () => {
    window.clearTimeout(timer.current);
  };

  useEffect(() => {
    start();
    return stop;
    // Restart only for a new toast; hover pauses and resumes manually.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast.id]);

  return (
    <div
      role={toast.tone === 'danger' ? 'alert' : 'status'}
      onPointerEnter={stop}
      onPointerLeave={start}
      onFocus={stop}
      onBlur={start}
      className={cn(
        'animate-sheet-in pointer-events-auto flex min-h-11 items-center gap-3 rounded-lg border py-1.5 pr-1.5 pl-4 text-sm shadow-xl',
        toast.tone === 'danger'
          ? 'bg-bg-elevated border-danger/40 text-fg'
          : 'bg-bg-elevated border-border text-fg',
      )}
    >
      <span className="flex-1">{toast.message}</span>
      {toast.action && (
        <button
          type="button"
          className="text-accent hover:bg-surface-hover rounded-md px-2.5 py-1.5 font-semibold"
          onClick={() => {
            toast.action?.run();
            dismiss(toast.id);
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button
        type="button"
        aria-label={t('common.close')}
        className="text-fg-muted hover:bg-surface-hover hover:text-fg rounded-md p-1.5"
        onClick={() => {
          dismiss(toast.id);
        }}
      >
        <X className="size-4" />
      </button>
    </div>
  );
}

/** Renders toasts above everything, clear of the mobile tab bar. */
export function Toaster() {
  const toasts = useToasts((state) => state.toasts);
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.5rem)] z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6"
    >
      {toasts.map((item) => (
        <ToastView key={item.id} toast={item} />
      ))}
    </div>
  );
}
