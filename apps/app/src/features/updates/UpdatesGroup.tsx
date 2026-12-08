import { useSuspenseQuery } from '@tanstack/react-query';
import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { SettingsGroup, SwitchField } from '@/features/settings/controls';
import { useUpdateSettings } from '@/features/settings/useUpdateSettings';
import { bytes, day } from '@/lib/format';
import { settingsQuery } from '@/lib/queries';

import { downloadedFraction, type UpdateStatus, useUpdates } from './store';

/** The Markdown renderer loads only when there are notes to show. */
const ReleaseNotes = lazy(() => import('./ReleaseNotes'));

function DownloadBar({ state }: { state: Extract<UpdateStatus, { status: 'downloading' }> }) {
  const { t } = useTranslation();
  const fraction = downloadedFraction(state.progress);
  const label = t('updates.downloading', { version: state.update.version });
  return (
    <div className="mt-2">
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        {...(fraction === null ? {} : { 'aria-valuenow': Math.round(fraction * 100) })}
        className="bg-surface-active h-1.5 overflow-hidden rounded-full"
      >
        {fraction === null ? (
          // No size yet, or the server sends none: a bar that moves, so
          // the download does not look stuck.
          <div className="bg-accent animate-indeterminate h-full w-2/5 rounded-full motion-reduce:w-full motion-reduce:animate-none motion-reduce:opacity-40" />
        ) : (
          <div
            className="bg-accent h-full rounded-full transition-[width] duration-200"
            style={{ width: `${String(fraction * 100)}%` }}
          />
        )}
      </div>
      {state.progress && (
        <p className="text-fg-muted mt-1 font-mono text-xs">
          {state.progress.total
            ? `${bytes(state.progress.downloaded)} / ${bytes(state.progress.total)}`
            : bytes(state.progress.downloaded)}
        </p>
      )}
    </div>
  );
}

interface Status {
  title: string;
  detail?: string;
  /** Working on it; nothing to do but wait. */
  busy?: boolean;
  action?: { label: string; run: () => void; primary?: boolean };
  /** Release notes of an available update, as written (Markdown). */
  notes?: string | undefined;
}

/** What the status line says, and the one thing the user can do next. */
function useStatus(version: string): Status {
  const { t } = useTranslation();
  const { state, check, install, restart } = useUpdates();
  const checkNow = () => void check();

  switch (state.status) {
    case 'idle':
      return {
        title: t('updates.current', { version }),
        action: { label: t('updates.check'), run: checkNow },
      };
    case 'checking':
      return { title: t('updates.checking'), busy: true };
    case 'upToDate':
      return {
        title: t('updates.upToDate'),
        detail: t('updates.current', { version }),
        action: { label: t('updates.checkAgain'), run: checkNow },
      };
    case 'available':
      return {
        title: t('updates.available', { version: state.update.version }),
        detail: state.update.date
          ? t('updates.published', { date: day(Date.parse(state.update.date)) })
          : t('updates.current', { version }),
        action: { label: t('updates.install'), run: () => void install(), primary: true },
        notes: state.update.notes,
      };
    case 'downloading':
      return { title: t('updates.downloading', { version: state.update.version }), busy: true };
    case 'ready':
      return {
        title: t('updates.ready', { version: state.update.version }),
        detail: t('updates.readyHint'),
        action: { label: t('updates.restart'), run: () => void restart(), primary: true },
      };
    case 'failed':
      return {
        title: state.during === 'check' ? t('updates.checkFailed') : t('updates.installFailed'),
        detail:
          state.during === 'check' ? t('updates.checkFailedHint') : t('updates.installFailedHint'),
        action: { label: t('updates.retry'), run: checkNow },
      };
  }
}

/**
 * The update controls of the About page: where updating stands, the next
 * step, and whether to look for new versions by itself.
 */
export function UpdatesGroup({ version }: { version: string }) {
  const { t } = useTranslation();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const update = useUpdateSettings();
  const state = useUpdates((store) => store.state);
  const status = useStatus(version);

  return (
    <SettingsGroup title={t('updates.title')}>
      <div className="py-3">
        <div className="flex items-center gap-4">
          <div className="min-w-0 flex-1" aria-live="polite">
            <p className="text-sm font-medium">{status.title}</p>
            {status.detail && <p className="text-fg-muted text-sm">{status.detail}</p>}
          </div>
          {status.busy && <Spinner className="size-4" />}
          {status.action && (
            <Button
              size="sm"
              variant={status.action.primary ? 'primary' : 'secondary'}
              onClick={status.action.run}
            >
              {status.action.label}
            </Button>
          )}
        </div>
        {state.status === 'downloading' && <DownloadBar state={state} />}
        {status.notes && (
          <details className="mt-3 text-sm">
            <summary className="text-fg-muted hover:text-fg cursor-pointer">
              {t('updates.notes')}
            </summary>
            <div className="mt-2">
              <Suspense
                fallback={<p className="text-fg-muted whitespace-pre-wrap">{status.notes}</p>}
              >
                <ReleaseNotes notes={status.notes} />
              </Suspense>
            </div>
          </details>
        )}
      </div>
      <SwitchField
        label={t('updates.auto')}
        hint={t('updates.autoHint')}
        checked={settings.updates.checkAutomatically}
        onCheckedChange={(checkAutomatically) => {
          update((current) => ({
            ...current,
            updates: { ...current.updates, checkAutomatically },
          }));
        }}
      />
    </SettingsGroup>
  );
}
