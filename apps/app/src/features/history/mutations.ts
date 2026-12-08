import { type InfiniteData, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '@/lib/api';
import type { HistoryEntry } from '@/lib/bindings/HistoryEntry';
import { toIpcError } from '@/lib/ipc';
import { keys } from '@/lib/queries';
import { toast } from '@/stores/toasts';

function reportFailure(error: unknown): void {
  toast({ message: toIpcError(error).message, tone: 'danger' });
}

export function useHistoryActions() {
  const { t } = useTranslation();
  const client = useQueryClient();

  const invalidate = useCallback(() => {
    void client.invalidateQueries({ queryKey: keys.historyAll });
    void client.invalidateQueries({ queryKey: keys.today });
  }, [client]);

  /** Removes one view, at once on screen. */
  const remove = useCallback(
    async (id: number) => {
      await client.cancelQueries({ queryKey: keys.historyAll });
      const previous = client.getQueriesData<InfiniteData<HistoryEntry[]>>({
        queryKey: keys.historyAll,
      });
      client.setQueriesData<InfiniteData<HistoryEntry[]>>({ queryKey: keys.historyAll }, (data) =>
        data
          ? { ...data, pages: data.pages.map((page) => page.filter((entry) => entry.id !== id)) }
          : data,
      );
      try {
        await api.history.remove(id);
      } catch (error) {
        for (const [key, data] of previous) client.setQueryData(key, data);
        reportFailure(error);
      } finally {
        invalidate();
      }
    },
    [client, invalidate],
  );

  /** Deletes views since `since` (a timestamp), or all of them. */
  const clear = useCallback(
    async (since: number | null) => {
      try {
        await api.history.clear(since);
        toast(t('history.cleared'));
      } catch (error) {
        reportFailure(error);
      } finally {
        invalidate();
      }
    },
    [invalidate, t],
  );

  return { remove, clear };
}
