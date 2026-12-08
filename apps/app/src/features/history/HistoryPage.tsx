import { useInfiniteQuery, useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { Bookmark, CheckCircle2, EyeOff, History, SearchX, Trash2, X } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Page } from '@/components/layout/Page';
import { usePageScrollRoot } from '@/components/layout/pageScroll';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { IconButton } from '@/components/ui/IconButton';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/Menu';
import { ProviderBadge } from '@/components/ui/ProviderBadge';
import { SearchField } from '@/components/ui/SearchField';
import { Spinner } from '@/components/ui/Spinner';
import { useItemActions } from '@/features/feed/actions';
import { ItemThumbnail } from '@/features/library/LibraryCard';
import { Viewer } from '@/features/viewer/Viewer';
import type { HistoryEntry } from '@/lib/bindings/HistoryEntry';
import type { ItemKey } from '@/lib/bindings/ItemKey';
import { duration, time } from '@/lib/format';
import { toIpcError } from '@/lib/ipc';
import { historyQuery, settingsQuery, useSaveSettings } from '@/lib/queries';
import { useSentinel } from '@/lib/useSentinel';
import { useIsSaved } from '@/stores/saved';

import { dayLabel, groupByDay } from './days';
import { useHistoryActions } from './mutations';

const route = getRouteApi('/shell/history');

const HOUR_MS = 3_600_000;

function startOfToday(): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

/** What you watched, newest first, grouped by day. */
export function HistoryPage() {
  const { t } = useTranslation();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const actions = useHistoryActions();
  const [confirmAll, setConfirmAll] = useState(false);

  const setSearch = useCallback(
    (q: string) => {
      void navigate({ search: { ...(q.trim() ? { q: q.trim() } : {}) }, replace: true });
    },
    [navigate],
  );

  return (
    <Page
      title={t('history.title')}
      actions={
        <Menu>
          <MenuTrigger asChild>
            <Button variant="ghost" size="sm">
              <Trash2 className="size-4" />
              <span className="max-sm:sr-only">{t('history.clear')}</span>
            </Button>
          </MenuTrigger>
          <MenuContent>
            <MenuItem
              onSelect={() => {
                void actions.clear(Date.now() - HOUR_MS);
              }}
            >
              {t('history.clearHour')}
            </MenuItem>
            <MenuItem
              onSelect={() => {
                void actions.clear(startOfToday());
              }}
            >
              {t('history.clearToday')}
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              danger
              onSelect={() => {
                setConfirmAll(true);
              }}
            >
              {t('history.clearAll')}
            </MenuItem>
          </MenuContent>
        </Menu>
      }
      toolbar={
        <SearchField
          value={search.q ?? ''}
          onSearch={setSearch}
          placeholder={t('history.searchPlaceholder')}
          className="sm:max-w-sm"
        />
      }
    >
      <HistoryOffBanner />
      <HistoryList key={search.q ?? ''} search={search.q ?? ''} />
      <ConfirmDialog
        open={confirmAll}
        onOpenChange={setConfirmAll}
        title={t('history.clear')}
        body={t('history.clearConfirm')}
        confirmLabel={t('common.delete')}
        onConfirm={() => {
          setConfirmAll(false);
          void actions.clear(null);
        }}
      />
    </Page>
  );
}

function HistoryOffBanner() {
  const { t } = useTranslation();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const save = useSaveSettings();
  if (settings.privacy.recordHistory) return null;
  return (
    <div className="border-border bg-surface mb-4 flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3">
      <EyeOff className="text-fg-muted size-5 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1 text-sm">
        <span className="font-medium">{t('history.off')}</span>{' '}
        <span className="text-fg-muted">{t('history.offBody')}</span>
      </p>
      <Button
        size="sm"
        onClick={() => {
          save.mutate({ ...settings, privacy: { ...settings.privacy, recordHistory: true } });
        }}
      >
        {t('history.turnOn')}
      </Button>
    </div>
  );
}

function HistoryList({ search }: { search: string }) {
  const { t } = useTranslation();
  const query = useInfiniteQuery(historyQuery(search));
  const [playing, setPlaying] = useState<ItemKey | null>(null);
  const entries = useMemo(() => query.data?.pages.flat() ?? [], [query.data]);
  const days = useMemo(() => groupByDay(entries, (entry) => entry.watchedAt), [entries]);
  const viewerEntries = useMemo(
    () => entries.map((entry) => ({ item: entry.item, saved: entry.saved })),
    [entries],
  );
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const sentinel = useSentinel(loadMore, {
    enabled: hasNextPage,
    generation: query.data?.pages.length ?? 0,
    root: usePageScrollRoot(),
  });

  if (query.isPending) {
    return (
      <div className="grid place-items-center py-16">
        <Spinner label={t('app.loading')} />
      </div>
    );
  }
  if (query.isError) {
    return (
      <EmptyState
        title={t('errors.loadFailed')}
        body={toIpcError(query.error).message}
        action={
          <Button
            onClick={() => {
              void query.refetch();
            }}
          >
            {t('common.retry')}
          </Button>
        }
      />
    );
  }
  if (entries.length === 0) {
    return search.trim() ? (
      <EmptyState
        icon={<SearchX />}
        title={t('history.noMatches.title')}
        body={t('history.noMatches.body', { search: search.trim() })}
      />
    ) : (
      <EmptyState
        icon={<History />}
        title={t('history.empty.title')}
        body={t('history.empty.body')}
      />
    );
  }

  return (
    <>
      {days.map((group) => (
        <section key={group.day} aria-labelledby={`day-${group.day}`} className="mb-6">
          <h2
            id={`day-${group.day}`}
            className="text-fg-muted mb-2 text-xs font-semibold tracking-wide uppercase"
          >
            {dayLabel(t, group)}
          </h2>
          <ul className="divide-border border-border divide-y overflow-hidden rounded-lg border">
            {group.entries.map((entry) => (
              <HistoryRow
                key={entry.id}
                entry={entry}
                onPlay={() => {
                  setPlaying(entry.item.key);
                }}
              />
            ))}
          </ul>
        </section>
      ))}
      <div ref={sentinel} className="flex justify-center py-4">
        {isFetchingNextPage && <Spinner label={t('app.loading')} />}
      </div>
      <Viewer
        title={t('history.title')}
        entries={viewerEntries}
        startKey={playing}
        onClose={() => {
          setPlaying(null);
        }}
        hasMore={hasNextPage}
        onLoadMore={loadMore}
      />
    </>
  );
}

function HistoryRow({ entry, onPlay }: { entry: HistoryEntry; onPlay: () => void }) {
  const { t } = useTranslation();
  const itemActions = useItemActions();
  const historyActions = useHistoryActions();
  const saved = useIsSaved(entry.item.key, entry.saved);
  const { item } = entry;
  const author = item.author.displayName || item.author.handle;
  return (
    // As in the library: the author's name is the button, stretched over
    // the row so the whole row plays the video.
    <li className="group hover:bg-surface-hover/60 relative flex items-center gap-3 p-2 pe-3">
      <ItemThumbnail
        item={item}
        showDuration={false}
        className="aspect-[9/16] w-12 shrink-0 rounded-md sm:w-14"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <ProviderBadge provider={item.provider} compact />
          <button
            type="button"
            onClick={onPlay}
            aria-label={t('library.play', { author })}
            className="after:ring-accent min-w-0 truncate text-start text-sm font-medium outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset"
          >
            {author}
          </button>
          <span className="text-fg-subtle truncate text-xs max-sm:hidden">
            @{item.author.handle}
          </span>
        </div>
        {item.caption && (
          <p className="text-fg-muted mt-0.5 line-clamp-1 text-sm break-all">{item.caption}</p>
        )}
        <p className="text-fg-subtle mt-0.5 flex items-center gap-1.5 text-xs">
          <time dateTime={new Date(entry.watchedAt).toISOString()}>{time(entry.watchedAt)}</time>
          <span aria-hidden>·</span>
          <span>{t('history.watched', { duration: duration(entry.watchMs) })}</span>
          {entry.completed && (
            <CheckCircle2 className="size-3.5" aria-label={t('history.completed')} />
          )}
        </p>
      </div>
      <IconButton
        label={saved ? t('item.unsave') : t('item.save')}
        size="sm"
        className="relative z-10"
        aria-pressed={saved}
        onClick={() => {
          void itemActions.setSaved(item, !saved);
        }}
      >
        <Bookmark className={cn(saved && 'fill-accent text-accent')} />
      </IconButton>
      <IconButton
        label={t('history.remove')}
        size="sm"
        className="relative z-10"
        onClick={() => {
          void historyActions.remove(entry.id);
        }}
      >
        <X />
      </IconButton>
    </li>
  );
}
