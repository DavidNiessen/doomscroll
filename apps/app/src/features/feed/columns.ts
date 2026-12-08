/**
 * Live feed columns register their controls here so keyboard shortcuts
 * and the command palette can act on the focused one.
 */
import type { FeedId } from '@/lib/bindings/FeedId';

export interface ColumnController {
  next: () => void;
  previous: () => void;
  togglePause: () => void;
  /** Seconds relative to the current position. */
  seekBy: (delta: number) => void;
  toggleSave: () => void;
  openOriginal: () => void;
  refresh: () => void;
  /** Brings the column into view (board pagers, narrow windows). */
  reveal: () => void;
}

const controllers = new Map<FeedId, ColumnController>();

export const columns = {
  register(id: FeedId, controller: ColumnController): () => void {
    controllers.set(id, controller);
    return () => {
      if (controllers.get(id) === controller) controllers.delete(id);
    };
  },
  get(id: FeedId | null): ColumnController | undefined {
    return id ? controllers.get(id) : undefined;
  },
  all(): ColumnController[] {
    return [...controllers.values()];
  },
};
