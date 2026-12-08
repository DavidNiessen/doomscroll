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

/** A non-empty string search parameter, or nothing. */
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

const libraryRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/library',
  validateSearch: (search: Record<string, unknown>): { collection?: string; q?: string } => {
    const collection = text(search.collection);
    const q = text(search.q);
    return { ...(collection ? { collection } : {}), ...(q ? { q } : {}) };
  },
  component: LibraryPage,
});

const historyRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/history',
  validateSearch: (search: Record<string, unknown>): { q?: string } => {
    const q = text(search.q);
    return q ? { q } : {};
  },
  component: HistoryPage,
});

const statsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/stats',
  validateSearch: (search: Record<string, unknown>): { range?: StatsRange } => {
    const range = parseStatsRange(search.range);
    // The default range keeps the URL clean.
    return range && range !== DEFAULT_STATS_RANGE ? { range } : {};
  },
  component: StatsPage,
});

export const settingsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/settings',
  validateSearch: (search: Record<string, unknown>): { section?: SettingsSection } =>
    typeof search.section === 'string' && isSettingsSection(search.section)
      ? { section: search.section }
      : {},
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
