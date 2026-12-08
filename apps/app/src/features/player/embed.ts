import { useQuery } from '@tanstack/react-query';

import { api } from '@/lib/api';
import { keys } from '@/lib/queries';

/** The YouTube embed page the app serves; see `src-tauri/src/embed.rs`. */
export interface EmbedPage {
  /** The page, e.g. `http://127.0.0.1:49152/embed/`. */
  url: string;
  /** Its origin: where commands go and events must come from. */
  origin: string;
}

export function embedPage(url: string): EmbedPage {
  return { url, origin: new URL(url).origin };
}

/**
 * Where the embed page is. It stays put while the app runs unless the
 * system takes its port away.
 */
export function useEmbedPage() {
  return useQuery({
    queryKey: keys.embedPage,
    queryFn: async () => embedPage(await api.embedPageUrl()),
    staleTime: Infinity,
  });
}
