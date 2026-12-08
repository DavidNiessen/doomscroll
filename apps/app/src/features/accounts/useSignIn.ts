import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '@/lib/api';
import type { Account } from '@/lib/bindings/Account';
import type { ProviderId } from '@/lib/bindings/ProviderId';
import { toIpcError } from '@/lib/ipc';
import { providerName } from '@/lib/labels';
import { keys } from '@/lib/queries';
import { toast } from '@/stores/toasts';

/**
 * Opens the provider's sign-in window. Resolves with the new account, or
 * `null` if the user closed the window without signing in.
 */
export function useSignIn() {
  const { t } = useTranslation();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (provider: ProviderId): Promise<Account | null> => api.accounts.signIn(provider),
    onSuccess: async (account, provider) => {
      await client.invalidateQueries({ queryKey: keys.accounts });
      toast(
        account
          ? t('feed.signedIn', { provider: providerName(t, provider) })
          : t('feed.signInCancelled'),
      );
    },
    onError: (error) => {
      toast({ message: toIpcError(error).message, tone: 'danger' });
    },
  });
}
