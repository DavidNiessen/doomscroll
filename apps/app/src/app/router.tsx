import type { QueryClient } from '@tanstack/react-query';
import {
  createHashHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  redirect,
} from '@tanstack/react-router';

import { BoardPage } from '@/features/board/BoardPage';
import { NoBoards } from '@/features/board/NoBoards';
import { HistoryPage } from '@/features/history/HistoryPage';
import { LibraryPage } from '@/features/library/LibraryPage';
import { Onboarding } from '@/features/onboarding/Onboarding';
import { isSettingsSection, type SettingsSection } from '@/features/settings/sections';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { Shell } from '@/features/shell/Shell';
import { DEFAULT_STATS_RANGE, parseStatsRange, type StatsRange } from '@/features/stats/range';
import { StatsPage } from '@/features/stats/StatsPage';
import { boardsQuery, providersQuery, settingsQuery } from '@/lib/queries';
import { useUi } from '@/stores/ui';

import { ErrorFallback } from './ErrorBoundary';
import { RootEffects } from './RootEffects';

// `staleTime: 'static'` answers from the cache when the data was loaded
// before; mutations keep that cache current.

export interface RouterContext {
  queryClient: QueryClient;
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  // Everything below may assume these are cached.
  loader: async ({ context: { queryClient } }) => {
    await Promise.all([
      queryClient.query({ ...settingsQuery, staleTime: 'static' }),
      queryClient.query({ ...providersQuery, staleTime: 'static' }),
      queryClient.query({ ...boardsQuery, staleTime: 'static' }),
    ]);
  },
  component: () => (
    <>
      <RootEffects />
      <Outlet />
    </>
  ),
});

const welcomeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/welcome',
  component: Onboarding,
});

const shellRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'shell',
  beforeLoad: async ({ context: { queryClient } }) => {
    const settings = await queryClient.query({ ...settingsQuery, staleTime: 'static' });
    if (!settings.onboardingCompleted) throw redirect({ to: '/welcome', replace: true });
  },
  component: Shell,
});

const indexRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/',
  beforeLoad: async ({ context: { queryClient } }) => {
    const boards = await queryClient.query({ ...boardsQuery, staleTime: 'static' });
    const last = useUi.getState().lastBoardId;
    const target = boards.find((board) => board.id === last) ?? boards[0];
    if (target) {
      throw redirect({ to: '/boards/$boardId', params: { boardId: target.id }, replace: true });
    }
  },
  component: NoBoards,
});

const boardRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/boards/$boardId',
  beforeLoad: async ({ context: { queryClient }, params }) => {
    const boards = await queryClient.query({ ...boardsQuery, staleTime: 'static' });
    if (!boards.some((board) => board.id === params.boardId)) {
      throw redirect({ to: '/', replace: true });
    }
  },
  component: function BoardRoute() {
    const { boardId } = boardRoute.useParams();
    return <BoardPage key={boardId} boardId={boardId} />;
  },
});

/**
 * A non-empty text search parameter, or nothing. The router parses values
 * that look like JSON, so a search for `123` arrives as a number.
 */
function text(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' && value.trim() ? value : undefined;
}

/*
 * The router hands a page the search parameters as they are in the URL,
 * with what `validateSearch` returns laid over them. So every validator
 * returns each key it owns, `undefined` when the URL holds no valid
 * value: otherwise the raw value, such as `?section=bogus`, would reach
 * the page.
 */

const libraryRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/library',
  validateSearch: (
    search: Record<string, unknown>,
  ): { collection?: string | undefined; q?: string | undefined } => ({
    collection: text(search.collection),
    q: text(search.q),
  }),
  component: LibraryPage,
});

const historyRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/history',
  validateSearch: (search: Record<string, unknown>): { q?: string | undefined } => ({
    q: text(search.q),
  }),
  component: HistoryPage,
});

const statsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/stats',
  validateSearch: (search: Record<string, unknown>): { range?: StatsRange | undefined } => {
    const range = parseStatsRange(search.range);
    // The default range keeps the URL clean.
    return { range: range && range !== DEFAULT_STATS_RANGE ? range : undefined };
  },
  component: StatsPage,
});

export const settingsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/settings',
  validateSearch: (search: Record<string, unknown>): { section?: SettingsSection | undefined } => ({
    section:
      typeof search.section === 'string' && isSettingsSection(search.section)
        ? search.section
        : undefined,
  }),
  component: SettingsPage,
});

const routeTree = rootRoute.addChildren([
  welcomeRoute,
  shellRoute.addChildren([
    indexRoute,
    boardRoute,
    libraryRoute,
    historyRoute,
    statsRoute,
    settingsRoute,
  ]),
]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({
    routeTree,
    // Hash URLs work from any origin: tauri://, http://localhost and files.
    history: createHashHistory(),
    context: { queryClient },
    defaultPreload: 'intent',
    defaultErrorComponent: ({ error }) => (
      <ErrorFallback error={error instanceof Error ? error : new Error(String(error))} />
    ),
    scrollRestoration: false,
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
