import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

import { useFeeds } from '@/features/feed/store';
import { useSession } from '@/features/wellbeing/session';
import { api } from '@/lib/api';
import { toIpcError } from '@/lib/ipc';
import { useSaved } from '@/stores/saved';
import { toast } from '@/stores/toasts';
import { useUi } from '@/stores/ui';

/**
 * Deletes everything the backend stored (settings stay), then forgets
 * what the UI kept about it and starts from the empty app.
 */
export function useWipeData() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: api.data.wipe,
    onSuccess: async () => {
      useFeeds.getState().resetAll();
      useSaved.getState().clear();
      useSession.getState().setBoard(null);
      useUi.setState({ lastBoardId: null, soloFeedId: null, dialog: null });
      await client.invalidateQueries();
      await navigate({ to: '/', replace: true });
      toast(t('settings.wiped'));
    },
    onError: (error) => {
      toast({ message: toIpcError(error).message, tone: 'danger' });
    },
  });
}
