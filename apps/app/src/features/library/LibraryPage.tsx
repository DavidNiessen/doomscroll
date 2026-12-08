import { useInfiniteQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { Bookmark, FolderPlus, MoreHorizontal, Pencil, SearchX, Trash2 } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Page } from '@/components/layout/Page';
import { usePageScrollRoot } from '@/components/layout/pageScroll';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { IconButton } from '@/components/ui/IconButton';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/Menu';
import { NameDialog } from '@/components/ui/NameDialog';
import { SearchField } from '@/components/ui/SearchField';
import { Spinner } from '@/components/ui/Spinner';
import { Viewer } from '@/features/viewer/Viewer';
import type { Collection } from '@/lib/bindings/Collection';
import type { ItemKey } from '@/lib/bindings/ItemKey';
import type { LibraryEntry } from '@/lib/bindings/LibraryEntry';
import { toIpcError } from '@/lib/ipc';
import { libraryQuery, useCollections } from '@/lib/queries';
import { useSentinel } from '@/lib/useSentinel';

import { collectionName, DEFAULT_COLLECTION } from './collections';
import { LibraryCard } from './LibraryCard';
import { useCollectionActions, useLibraryActions } from './mutations';

const route = getRouteApi('/shell/library');

const NO_COLLECTIONS: readonly Collection[] = [];

type CollectionDialogState =
  | { kind: 'create'; addTo?: LibraryEntry }
  | { kind: 'rename'; collection: Collection }
  | { kind: 'delete'; collection: Collection };

/** Saved items in a grid, by collection, with search and a full-screen player. */
export function LibraryPage() {
  const { t } = useTranslation();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const collectionsQuery = useCollections();
  const collections = collectionsQuery.data ?? NO_COLLECTIONS;
  const selected = collections.find((collection) => collection.id === search.collection) ?? null;
  const [dialog, setDialog] = useState<CollectionDialogState | null>(null);
  const collectionActions = useCollectionActions();
  const libraryActions = useLibraryActions();

  const setSearch = useCallback(
    (q: string) => {
      void navigate({
        search: ({ collection }) => ({
          ...(collection ? { collection } : {}),
          ...(q.trim() ? { q: q.trim() } : {}),
        }),
        replace: true,
      });
    },
    [navigate],
  );
  const selectCollection = (id: string | null) => {
    void navigate({
      search: ({ q }) => ({ ...(id ? { collection: id } : {}), ...(q ? { q } : {}) }),
    });
  };

  const createCollection = async (name: string, addTo?: LibraryEntry): Promise<boolean> => {
    const collection = await collectionActions.create(name);
    if (!collection) return false;
    if (addTo) await libraryActions.setInCollection(addTo, collection.id, true);
    return true;
  };

  return (
    <Page
      title={t('library.title')}
      actions={
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setDialog({ kind: 'create' });
          }}
        >
          <FolderPlus className="size-4" />
          <span className="max-sm:sr-only">{t('library.newCollection')}</span>
        </Button>
      }
      toolbar={
        <div className="flex flex-col gap-3">
          <SearchField
            value={search.q ?? ''}
            onSearch={setSearch}
            placeholder={t('library.searchPlaceholder')}
            className="sm:max-w-sm"
          />
          <CollectionTabs
            collections={collections}
            selected={selected}
            onSelect={selectCollection}
            onRename={(collection) => {
              setDialog({ kind: 'rename', collection });
            }}
            onDelete={(collection) => {
              setDialog({ kind: 'delete', collection });
            }}
          />
        </div>
      }
    >
      <LibraryGrid
        // A new filter is a new list: start from its top.
        key={`${selected?.id ?? ''}:${search.q ?? ''}`}
        search={search.q ?? ''}
        collection={selected}
        collections={collections}
        onNewCollection={(addTo) => {
          setDialog({ kind: 'create', addTo });
        }}
      />

      <NameDialog
        open={dialog?.kind === 'create' || dialog?.kind === 'rename'}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        title={
          dialog?.kind === 'rename' ? t('library.renameCollection') : t('library.newCollection')
        }
        label={t('library.collectionName')}
        initialName={dialog?.kind === 'rename' ? dialog.collection.name : ''}
        submitLabel={dialog?.kind === 'rename' ? t('common.rename') : t('common.create')}
        onSubmit={async (name) => {
          if (dialog?.kind === 'rename')
            return collectionActions.rename(dialog.collection.id, name);
          return createCollection(name, dialog?.kind === 'create' ? dialog.addTo : undefined);
        }}
      />
      <ConfirmDialog
        open={dialog?.kind === 'delete'}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        title={t('library.deleteCollection')}
        body={
          dialog?.kind === 'delete'
            ? t('library.deleteCollectionConfirm', { name: dialog.collection.name })
            : ''
        }
        confirmLabel={t('common.delete')}
        onConfirm={() => {
          if (dialog?.kind !== 'delete') return;
          const { id } = dialog.collection;
          setDialog(null);
          void collectionActions.remove(id).then((done) => {
            if (done && selected?.id === id) selectCollection(null);
          });
        }}
      />
    </Page>
  );
}

function CollectionTabs({
  collections,
  selected,
  onSelect,
  onRename,
  onDelete,
}: {
  collections: readonly Collection[];
  selected: Collection | null;
  onSelect: (id: string | null) => void;
  onRename: (collection: Collection) => void;
  onDelete: (collection: Collection) => void;
}) {
  const { t } = useTranslation();
  const chip = (active: boolean) =>
    cn(
      'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors',
      active
        ? 'border-fg bg-fg text-bg'
        : 'border-border text-fg-muted hover:text-fg hover:bg-surface-hover',
    );
  return (
    <nav
      aria-label={t('library.collections')}
      className="-mx-4 flex scrollbar-none items-center gap-2 overflow-x-auto px-4 md:-mx-6 md:px-6"
    >
      <button
        type="button"
        className={chip(selected === null)}
        aria-current={selected === null ? 'page' : undefined}
        onClick={() => {
          onSelect(null);
        }}
      >
        {t('library.all')}
      </button>
      {collections.map((collection) => {
        const active = selected?.id === collection.id;
        return (
          <span key={collection.id} className="flex shrink-0 items-center">
            <button
              type="button"
              className={chip(active)}
              aria-current={active ? 'page' : undefined}
              onClick={() => {
                onSelect(collection.id);
              }}
            >
              {collectionName(t, collection)}
              <span className={cn('tabular-nums', active ? 'opacity-70' : 'text-fg-subtle')}>
                {collection.itemCount}
              </span>
            </button>
            {active && collection.id !== DEFAULT_COLLECTION && (
              <Menu>
                <MenuTrigger asChild>
                  <IconButton label={t('common.more')} size="sm" tooltip={false} className="ms-0.5">
                    <MoreHorizontal />
                  </IconButton>
                </MenuTrigger>
                <MenuContent align="start">
                  <MenuItem
                    icon={<Pencil />}
                    onSelect={() => {
                      onRename(collection);
                    }}
                  >
                    {t('common.rename')}
                  </MenuItem>
                  <MenuItem
                    icon={<Trash2 />}
                    danger
                    onSelect={() => {
                      onDelete(collection);
                    }}
                  >
                    {t('library.deleteCollection')}
                  </MenuItem>
                </MenuContent>
              </Menu>
            )}
          </span>
        );
      })}
    </nav>
  );
}

function LibraryGrid({
  search,
  collection,
  collections,
  onNewCollection,
}: {
  search: string;
  collection: Collection | null;
  collections: readonly Collection[];
  onNewCollection: (addTo: LibraryEntry) => void;
}) {
  const { t } = useTranslation();
  const query = useInfiniteQuery(libraryQuery({ search, collectionId: collection?.id ?? null }));
  const actions = useLibraryActions();
  const [playing, setPlaying] = useState<ItemKey | null>(null);
  const entries = useMemo(() => query.data?.pages.flat() ?? [], [query.data]);
  const viewerEntries = useMemo(
    () => entries.map((entry) => ({ item: entry.item, saved: entry.collections.length > 0 })),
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

  if (query.isPending) return <GridSkeleton />;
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
    if (search.trim()) {
      return (
        <EmptyState
          icon={<SearchX />}
          title={t('library.noMatches.title')}
          body={t('library.noMatches.body', { search: search.trim() })}
        />
      );
    }
    return collection ? (
      <EmptyState
        icon={<Bookmark />}
        title={t('library.emptyCollection.title')}
        body={t('library.emptyCollection.body')}
      />
    ) : (
      <EmptyState
        icon={<Bookmark />}
        title={t('library.empty.title')}
        body={t('library.empty.body')}
      />
    );
  }

  return (
    <>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-x-3 gap-y-5">
        {entries.map((entry) => (
          <LibraryCard
            key={entry.item.key}
            item={entry.item}
            collections={collections}
            memberOf={entry.collections}
            onPlay={() => {
              setPlaying(entry.item.key);
            }}
            onToggleCollection={(collectionId, member) => {
              void actions.setInCollection(entry, collectionId, member);
            }}
            onNewCollection={() => {
              onNewCollection(entry);
            }}
            onRemove={() => {
              void actions.remove(entry);
            }}
          />
        ))}
      </div>
      <div ref={sentinel} className="flex justify-center py-6">
        {isFetchingNextPage && <Spinner label={t('app.loading')} />}
      </div>
      <p className="text-fg-subtle pb-4 text-center text-xs">{t('library.cachedHint')}</p>
      <Viewer
        title={collection ? collectionName(t, collection) : t('library.title')}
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

function GridSkeleton() {
  return (
    <div
      aria-hidden
      className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-x-3 gap-y-5"
    >
      {Array.from({ length: 12 }, (_, index) => (
        <div key={index}>
          <div className="bg-surface aspect-[9/16] animate-pulse rounded-lg" />
          <div className="bg-surface mt-2 h-3 w-2/3 animate-pulse rounded" />
          <div className="bg-surface mt-1.5 h-3 w-full animate-pulse rounded" />
        </div>
      ))}
    </div>
  );
}
