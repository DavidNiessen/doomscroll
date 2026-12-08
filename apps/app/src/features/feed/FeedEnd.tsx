import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Filter, RefreshCw, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { api } from '@/lib/api';
import type { BoardId } from '@/lib/bindings/BoardId';
import type { Feed } from '@/lib/bindings/Feed';
import { toIpcError } from '@/lib/ipc';
import { providerName } from '@/lib/labels';
import { PROVIDER_ISSUE_URL } from '@/lib/links';
import { keys, useAppInfo } from '@/lib/queries';
import { toast } from '@/stores/toasts';
import { useUi } from '@/stores/ui';

import { describeFeedError } from './errors';
import { type FeedStream, MAX_EMPTY_BATCHES, useFeeds } from './store';

function Panel({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-fg-muted grid size-full place-items-center p-6 text-center text-sm">
      <div className="flex max-w-64 flex-col items-center gap-3">{children}</div>
    </div>
  );
}

/**
 * The slot after the last item: loading, errors, the end of the feed, or
 * the whole column while nothing has loaded yet.
 */
export function FeedEnd({
  feed,
  boardId,
  stream,
}: {
  feed: Feed;
  boardId: BoardId;
  stream: FeedStream | undefined;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const openDialog = useUi((state) => state.openDialog);
  const loadMore = useFeeds((state) => state.loadMore);
  const refresh = useFeeds((state) => state.refresh);
  const retryFailed = useFeeds((state) => state.retryFailed);
  const { data: info } = useAppInfo();
  /** The provider's page is on screen, waiting for the user to close it. */
  const [checking, setChecking] = useState(false);
  const retry = () => void loadMore(feed.id);
  const showError = (error: unknown) => {
    toast({ message: toIpcError(error).message, tone: 'danger' });
  };

  if (
    !stream ||
    stream.status === 'loading' ||
    (stream.status === 'idle' && !stream.exhausted && stream.emptyBatches < MAX_EMPTY_BATCHES)
  ) {
    if (stream && stream.items.length > 0) {
      return (
        <Panel>
          <Spinner />
          {t('feed.loadingMore')}
        </Panel>
      );
    }
    return (
      <div className="relative size-full overflow-hidden bg-black/90" aria-busy>
        <div className="bg-surface/40 absolute inset-0 animate-pulse" />
        <div className="absolute inset-x-3 bottom-5 flex flex-col gap-2">
          <div className="bg-surface-active h-8 w-36 rounded-full" />
          <div className="bg-surface-active h-3 w-4/5 rounded" />
          <div className="bg-surface-active h-3 w-3/5 rounded" />
        </div>
        <span className="sr-only">{t('app.loading')}</span>
      </div>
    );
  }

  if (stream.status === 'error' && stream.error) {
    const view = describeFeedError(t, stream.error, feed.provider, {
      canShowPage: info?.mobile === false,
    });
    const tryAgain = () => {
      if (!view.freshRetry) {
        retry();
        return;
      }
      api.feeds.resetSession(feed.id).then(retry).catch(showError);
    };
    const showCheck = () => {
      setChecking(true);
      const title = t('feed.errors.checkTitle', { provider: providerName(t, feed.provider) });
      api.feeds
        .showCheck(feed.id, title)
        // Every feed on this provider page was waiting for the same check.
        .then(() => retryFailed(feed.provider, feed.accountId ?? null))
        .catch(showError)
        .finally(() => {
          setChecking(false);
        });
    };
    return (
      <Panel>
        <AlertTriangle className="text-warning size-8" aria-hidden />
        <p role="alert" className="text-fg">
          {view.message}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          {view.remedy === 'signIn' && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                openDialog({ kind: 'editFeed', boardId, feedId: feed.id });
              }}
            >
              {t('feed.errors.signIn')}
            </Button>
          )}
          {view.remedy === 'reauthenticate' && feed.accountId && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                if (!feed.accountId) return;
                api.accounts
                  .reauthenticate(feed.accountId)
                  .then(async (account) => {
                    await client.invalidateQueries({ queryKey: keys.accounts });
                    if (account) await refresh(feed.id);
                  })
                  .catch(showError);
              }}
            >
              {t('feed.errors.signIn')}
            </Button>
          )}
          {view.remedy === 'report' && (
            <Button
              size="sm"
              onClick={() => {
                void api.openInBrowser(PROVIDER_ISSUE_URL);
              }}
            >
              {t('feed.errors.reportIssue')}
            </Button>
          )}
          {view.remedy === 'verify' && (
            <Button variant="primary" size="sm" disabled={checking} onClick={showCheck}>
              {checking ? <Spinner className="size-4" /> : <ShieldCheck className="size-4" />}
              {t('feed.errors.showCheck')}
            </Button>
          )}
          {view.remedy !== 'none' && (
            <Button
              size="sm"
              variant={view.remedy === 'retry' ? 'primary' : 'secondary'}
              disabled={checking}
              onClick={tryAgain}
            >
              <RefreshCw className="size-4" />
              {t('common.retry')}
            </Button>
          )}
        </div>
        {checking && (
          <p role="status" className="text-fg-muted text-xs">
            {t('feed.errors.checkOpen')}
          </p>
        )}
      </Panel>
    );
  }

  if (stream.exhausted) {
    return (
      <Panel>
        <CheckCircle2 className="size-8" aria-hidden />
        <p className="text-fg">{t('feed.exhausted')}</p>
        {stream.hidden > 0 && <p>{t('feed.hidden', { count: stream.hidden })}</p>}
        <Button size="sm" onClick={() => void refresh(feed.id)}>
          <RefreshCw className="size-4" />
          {t('feed.refresh')}
        </Button>
      </Panel>
    );
  }

  // Several batches in a row were filtered away completely.
  return (
    <Panel>
      <Filter className="size-8" aria-hidden />
      <p className="text-fg">{t('feed.hidden', { count: stream.hidden })}</p>
      <Button size="sm" onClick={retry}>
        <RefreshCw className="size-4" />
        {t('common.retry')}
      </Button>
    </Panel>
  );
}
