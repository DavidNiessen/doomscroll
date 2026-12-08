/** Changes to collections and to what is saved where. */
import { type InfiniteData, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { useFeeds } from '@/features/feed/store';
import { api } from '@/lib/api';
import type { Collection } from '@/lib/bindings/Collection';
import type { CollectionId } from '@/lib/bindings/CollectionId';
import type { ItemKey } from '@/lib/bindings/ItemKey';
import type { LibraryEntry } from '@/lib/bindings/LibraryEntry';
import { toIpcError } from '@/lib/ipc';
import { keys } from '@/lib/queries';
import { useSaved } from '@/stores/saved';
import { toast } from '@/stores/toasts';

function reportFailure(error: unknown): void {
  toast({ message: toIpcError(error).message, tone: 'danger' });
}

/** Marks an item saved or not everywhere it is on screen. */
function markSaved(key: ItemKey, saved: boolean): void {
  useFeeds.getState().markSaved(key, saved);
  useSaved.getState().set(key, saved);
}

function useInvalidate() {
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: keys.libraryAll });
    void client.invalidateQueries({ queryKey: keys.collections });
    void client.invalidateQueries({ queryKey: keys.historyAll });
  }, [client]);
}

export function useCollectionActions() {
  const client = useQueryClient();
  const invalidate = useInvalidate();

  const create = useCallback(
    async (name: string): Promise<Collection | null> => {
      try {
        const collection = await api.collections.create(name);
        void client.invalidateQueries({ queryKey: keys.collections });
        return collection;
      } catch (error) {
        reportFailure(error);
        return null;
      }
    },
    [client],
  );

  const rename = useCallback(
    async (id: CollectionId, name: string): Promise<boolean> => {
      try {
        await api.collections.rename(id, name);
        void client.invalidateQueries({ queryKey: keys.collections });
        return true;
      } catch (error) {
        reportFailure(error);
        return false;
      }
    },
    [client],
  );

  const remove = useCallback(
    async (id: CollectionId): Promise<boolean> => {
      try {
        await api.collections.remove(id);
        invalidate();
        return true;
      } catch (error) {
        reportFailure(error);
        return false;
      }
    },
    [invalidate],
  );

  return { create, rename, remove };
}

export function useLibraryActions() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const invalidate = useInvalidate();

  /** Rewrites an entry's collections in every cached library page. */
  const patch = useCallback(
    (key: ItemKey, update: (collections: CollectionId[]) => CollectionId[]) => {
      client.setQueriesData<InfiniteData<LibraryEntry[]>>({ queryKey: keys.libraryAll }, (data) =>
        data
          ? {
              ...data,
              pages: data.pages.map((page) =>
                page.map((entry) =>
                  entry.item.key === key
                    ? { ...entry, collections: update(entry.collections) }
                    : entry,
                ),
              ),
            }
          : data,
      );
    },
    [client],
  );

  /** The entry's collections as the cache has them now (after optimistic patches). */
  const cachedCollections = useCallback(
    (key: ItemKey): CollectionId[] | undefined => {
      for (const [, data] of client.getQueriesData<InfiniteData<LibraryEntry[]>>({
        queryKey: keys.libraryAll,
      })) {
        const entry = data?.pages.flat().find((candidate) => candidate.item.key === key);
        if (entry) return entry.collections;
      }
      return undefined;
    },
    [client],
  );

  /** Adds an entry to a collection or takes it out of one. */
  const setInCollection = useCallback(
    async (entry: LibraryEntry, collectionId: CollectionId, member: boolean) => {
      const key = entry.item.key;
      await client.cancelQueries({ queryKey: keys.libraryAll });
      const toggle = (list: CollectionId[], add: boolean) =>
        add ? [...new Set([...list, collectionId])] : list.filter((id) => id !== collectionId);
      patch(key, (list) => toggle(list, member));
      try {
        if (member) await api.library.save(key, collectionId);
        else await api.library.unsave(key, collectionId);
        const now = cachedCollections(key) ?? toggle(entry.collections, member);
        markSaved(key, now.length > 0);
      } catch (error) {
        patch(key, (list) => toggle(list, !member));
        reportFailure(error);
      } finally {
        invalidate();
      }
    },
    [client, patch, cachedCollections, invalidate],
  );

  /** Takes an entry out of every collection, with an undo. */
  const remove = useCallback(
    async (entry: LibraryEntry) => {
      const key = entry.item.key;
      try {
        await api.library.unsave(key);
        markSaved(key, false);
      } catch (error) {
        reportFailure(error);
        return;
      } finally {
        invalidate();
      }
      toast({
        message: t('library.removed'),
        action: {
          label: t('item.undo'),
          run: () => {
            void (async () => {
              try {
                for (const collectionId of entry.collections) {
                  await api.library.save(key, collectionId);
                }
                markSaved(key, true);
              } catch (error) {
                reportFailure(error);
              } finally {
                invalidate();
              }
            })();
          },
        },
      });
    },
    [invalidate, t],
  );

  return { setInCollection, remove };
}
