/** Board and feed changes, keeping the cached board list in sync. */
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { api } from '@/lib/api';
import type { Board } from '@/lib/bindings/Board';
import type { BoardId } from '@/lib/bindings/BoardId';
import type { FeedId } from '@/lib/bindings/FeedId';
import type { NewFeed } from '@/lib/bindings/NewFeed';
import { keys } from '@/lib/queries';
import { outsideLength } from '@/lib/videoLength';

import { feedSignature, useFeeds } from '../feed/store';

function useBoardsCache() {
  const client = useQueryClient();
  return {
    update(change: (boards: Board[]) => Board[]) {
      client.setQueryData<Board[]>(keys.boards, (boards) => (boards ? change(boards) : boards));
    },
    invalidate() {
      return client.invalidateQueries({ queryKey: keys.boards });
    },
  };
}

function replaceBoard(boards: Board[], board: Board): Board[] {
  return boards.map((existing) => (existing.id === board.id ? board : existing));
}

export function useCreateBoard() {
  const cache = useBoardsCache();
  return useMutation({
    mutationFn: ({ name, icon, feeds }: { name: string; icon: string | null; feeds: NewFeed[] }) =>
      api.boards.create(name, icon, feeds),
    onSuccess: (board) => {
      cache.update((boards) => [...boards, board]);
    },
  });
}

export function useUpdateBoard() {
  const cache = useBoardsCache();
  return useMutation({
    mutationFn: ({ id, name, icon }: { id: BoardId; name: string; icon: string | null }) =>
      api.boards.update(id, name, icon),
    onSuccess: (board) => {
      cache.update((boards) => replaceBoard(boards, board));
    },
  });
}

export function useDeleteBoard() {
  const cache = useBoardsCache();
  return useMutation({
    mutationFn: (id: BoardId) => api.boards.remove(id),
    onSuccess: (_result, id) => {
      cache.update((boards) => boards.filter((board) => board.id !== id));
    },
  });
}

export function useAddFeed() {
  const cache = useBoardsCache();
  return useMutation({
    mutationFn: ({ boardId, feed }: { boardId: BoardId; feed: NewFeed }) =>
      api.feeds.add(boardId, feed),
    onSuccess: (feed) => {
      cache.update((boards) =>
        boards.map((board) =>
          board.id === feed.boardId ? { ...board, feeds: [...board.feeds, feed] } : board,
        ),
      );
    },
  });
}

export function useUpdateFeed() {
  const cache = useBoardsCache();
  return useMutation({
    mutationFn: ({ id, feed }: { id: FeedId; feed: NewFeed }) => api.feeds.update(id, feed),
    onSuccess: (feed, { feed: change }) => {
      cache.update((boards) =>
        boards.map((board) => ({
          ...board,
          feeds: board.feeds.map((existing) => (existing.id === feed.id ? feed : existing)),
        })),
      );
      // A different source or account is a different stream: start over.
      // Otherwise keep the place, without the videos the feed's new length
      // leaves out; the next ones follow all of its new options.
      const previous = useFeeds.getState().streams[feed.id];
      if (previous && previous.signature !== feedSignature(change)) {
        useFeeds.getState().reset(feed.id);
      } else if (previous) {
        useFeeds
          .getState()
          .removeWhere((item) => outsideLength(item.durationMs, feed.options), feed.id);
      }
    },
  });
}

export function useRemoveFeed() {
  const cache = useBoardsCache();
  return useMutation({
    mutationFn: (id: FeedId) => api.feeds.remove(id),
    onSuccess: (_result, id) => {
      cache.update((boards) =>
        boards.map((board) => ({ ...board, feeds: board.feeds.filter((feed) => feed.id !== id) })),
      );
      useFeeds.getState().reset(id);
    },
  });
}

export function useReorderFeeds() {
  const cache = useBoardsCache();
  return useMutation({
    mutationFn: ({ boardId, ids }: { boardId: BoardId; ids: FeedId[] }) =>
      api.feeds.reorder(boardId, ids),
    onMutate: ({ boardId, ids }) => {
      cache.update((boards) =>
        boards.map((board) => {
          if (board.id !== boardId) return board;
          const order = new Map(ids.map((id, index) => [id, index]));
          const feeds = [...board.feeds].sort(
            (a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
          );
          return { ...board, feeds: feeds.map((feed, position) => ({ ...feed, position })) };
        }),
      );
    },
    onError: () => cache.invalidate(),
  });
}
