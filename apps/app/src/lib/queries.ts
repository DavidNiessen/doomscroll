/**
 * Server state: TanStack Query hooks over the backend commands. Feed items
 * are not here; feeds are streams with backend-side cursors (see
 * `features/feed/store.ts`).
 */
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { listen } from '@tauri-apps/api/event';
import { useEffect } from 'react';

import { api, EVENTS } from './api';
import type { AppSettings } from './bindings/AppSettings';
import type { LibraryQuery } from './bindings/LibraryQuery';

export const keys = {
  appInfo: ['appInfo'] as const,
  providers: ['providers'] as const,
  boards: ['boards'] as const,
  accounts: ['accounts'] as const,
  settings: ['settings'] as const,
  filters: ['filters'] as const,
  collections: ['collections'] as const,
  library: (query: LibraryQuery) => ['library', query] as const,
  libraryAll: ['library'] as const,
  history: (query: LibraryQuery) => ['history', query] as const,
  historyAll: ['history'] as const,
  stats: (days: number) => ['stats', days] as const,
  today: ['today'] as const,
};

export const providersQuery = queryOptions({
  queryKey: keys.providers,
  queryFn: api.providers,
  staleTime: Infinity,
});

export const settingsQuery = queryOptions({
  queryKey: keys.settings,
  queryFn: api.settings.get,
  staleTime: Infinity,
});

export const boardsQuery = queryOptions({
  queryKey: keys.boards,
  queryFn: api.boards.list,
  staleTime: Infinity,
});

export const accountsQuery = queryOptions({
  queryKey: keys.accounts,
  queryFn: api.accounts.list,
  staleTime: Infinity,
});

export function useProviders() {
  return useQuery(providersQuery);
}

export function useBoards() {
  return useQuery(boardsQuery);
}

export function useAccounts() {
  return useQuery(accountsQuery);
}

export function useSettings() {
  return useQuery(settingsQuery);
}

export function useAppInfo() {
  return useQuery({ queryKey: keys.appInfo, queryFn: api.appInfo });
}

export function useFilters() {
  return useQuery({ queryKey: keys.filters, queryFn: api.filters.list, staleTime: Infinity });
}

export function useCollections() {
  return useQuery({ queryKey: keys.collections, queryFn: api.collections.list });
}

/**
 * Saves settings optimistically: the UI reacts at once and rolls back if
 * the backend refuses.
 */
export function useSaveSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: api.settings.save,
    onMutate: async (next: AppSettings) => {
      await client.cancelQueries({ queryKey: keys.settings });
      const previous = client.getQueryData<AppSettings>(keys.settings);
      client.setQueryData(keys.settings, next);
      return { previous };
    },
    onError: (_error, _next, context) => {
      if (context?.previous) client.setQueryData(keys.settings, context.previous);
    },
    onSuccess: (saved) => {
      client.setQueryData(keys.settings, saved);
    },
  });
}

/** Refreshes account data whenever the backend reports a change. */
export function useAccountEvents(): void {
  const client = useQueryClient();
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen(EVENTS.accountsChanged, () => {
      void client.invalidateQueries({ queryKey: keys.accounts });
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [client]);
}
