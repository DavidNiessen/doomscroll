/** Things the user does with a single item, shared by overlay, menus and shortcuts. */
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '@/lib/api';
import type { FeedItem } from '@/lib/bindings/FeedItem';
import type { FilterRuleKind } from '@/lib/bindings/FilterRuleKind';
import { toIpcError } from '@/lib/ipc';
import { keys } from '@/lib/queries';
import { useSaved } from '@/stores/saved';
import { toast } from '@/stores/toasts';

import { useFeeds } from './store';

function reportFailure(error: unknown): void {
  toast({ message: toIpcError(error).message, tone: 'danger' });
}

export function useItemActions() {
  const { t } = useTranslation();
  const client = useQueryClient();

  const invalidateLibrary = useCallback(() => {
    void client.invalidateQueries({ queryKey: keys.libraryAll });
    void client.invalidateQueries({ queryKey: keys.collections });
    void client.invalidateQueries({ queryKey: keys.historyAll });
  }, [client]);

  /** Saves or unsaves, rolling the UI back if the backend refuses. */
  const persistSaved = useCallback(
    async (item: FeedItem, saved: boolean): Promise<boolean> => {
      const mark = (value: boolean) => {
        useFeeds.getState().markSaved(item.key, value);
        useSaved.getState().set(item.key, value);
      };
      mark(saved);
      try {
        if (saved) await api.library.save(item.key);
        else await api.library.unsave(item.key);
        invalidateLibrary();
        return true;
      } catch (error) {
        mark(!saved);
        reportFailure(error);
        return false;
      }
    },
    [invalidateLibrary],
  );

  const setSaved = useCallback(
    async (item: FeedItem, saved: boolean): Promise<boolean> => {
      const done = await persistSaved(item, saved);
      if (!done || !saved) return done;
      toast({
        message: t('item.savedToast'),
        action: {
          label: t('item.undo'),
          run: () => {
            void persistSaved(item, false);
          },
        },
      });
      return true;
    },
    [persistSaved, t],
  );

  const hide = useCallback(
    async (item: FeedItem, kind: Exclude<FilterRuleKind, 'keyword'>, value: string) => {
      try {
        const rule = await api.filters.add(kind, value, kind === 'creator' ? item.provider : null);
        void client.invalidateQueries({ queryKey: keys.filters });
        const target = value.toLowerCase();
        useFeeds
          .getState()
          .removeWhere((candidate) =>
            kind === 'creator'
              ? candidate.provider === item.provider &&
                candidate.author.handle.toLowerCase() === target
              : candidate.hashtags.includes(target),
          );
        toast({
          message:
            kind === 'creator'
              ? t('item.creatorHidden', { handle: value })
              : t('item.tagHidden', { tag: value }),
          action: {
            label: t('item.undo'),
            run: () => {
              void api.filters
                .remove(rule.id)
                .then(() => client.invalidateQueries({ queryKey: keys.filters }))
                .catch(reportFailure);
            },
          },
        });
      } catch (error) {
        reportFailure(error);
      }
    },
    [client, t],
  );

  const openOriginal = useCallback((item: FeedItem) => {
    void api.openInBrowser(item.permalink).catch(reportFailure);
  }, []);

  const copyLink = useCallback(
    async (item: FeedItem) => {
      try {
        await navigator.clipboard.writeText(item.permalink);
        toast(t('item.linkCopied'));
      } catch (error) {
        reportFailure(error);
      }
    },
    [t],
  );

  return { setSaved, hide, openOriginal, copyLink };
}
