import { queryOptions, useQuery } from '@tanstack/react-query';

import { api } from '@/lib/api';
import { keys } from '@/lib/queries';

import { useSession } from './session';

export const todayQuery = queryOptions({
  queryKey: keys.today,
  queryFn: () => api.usage.today(),
});

/**
 * Screen time today, live: what the backend recorded plus the time this
 * window has been visible since. Undefined until the first load.
 */
export function useTodayScreenTime(): number | undefined {
  const { data } = useQuery(todayQuery);
  const unreported = useSession((state) => state.unreportedMs);
  return data === undefined ? undefined : data + unreported;
}
