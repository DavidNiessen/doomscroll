import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import type { AppSettings } from '@/lib/bindings/AppSettings';
import { toIpcError } from '@/lib/ipc';
import { keys, useSaveSettings } from '@/lib/queries';
import { toast } from '@/stores/toasts';

/**
 * Changes settings from the latest cached copy (not the one a component
 * rendered with), so quick changes in a row all stick.
 */
export function useUpdateSettings() {
  const client = useQueryClient();
  const { mutate } = useSaveSettings();
  return useCallback(
    (recipe: (settings: AppSettings) => AppSettings) => {
      const current = client.getQueryData<AppSettings>(keys.settings);
      if (!current) return;
      mutate(recipe(current), {
        onError: (error) => {
          toast({ message: toIpcError(error).message, tone: 'danger' });
        },
      });
    },
    [client, mutate],
  );
}
