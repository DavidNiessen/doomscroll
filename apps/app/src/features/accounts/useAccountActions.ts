import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '@/lib/api';
import type { Account } from '@/lib/bindings/Account';
import { toIpcError } from '@/lib/ipc';
import { providerName } from '@/lib/labels';
import { keys } from '@/lib/queries';
import { toast } from '@/stores/toasts';

function reportFailure(error: unknown): void {
  toast({ message: toIpcError(error).message, tone: 'danger' });
}

/** Renaming, re-authenticating and removing signed-in accounts. */
export function useAccountActions() {
  const { t } = useTranslation();
  const client = useQueryClient();

  const refresh = useCallback(() => {
    void client.invalidateQueries({ queryKey: keys.accounts });
    // Feeds that used a removed account continue signed out.
    void client.invalidateQueries({ queryKey: keys.boards });
  }, [client]);

  const rename = useCallback(
    async (account: Account, label: string): Promise<boolean> => {
      try {
        await api.accounts.rename(account.id, label);
        return true;
      } catch (error) {
        reportFailure(error);
        return false;
      } finally {
        refresh();
      }
    },
    [refresh],
  );

  const reauthenticate = useCallback(
    async (account: Account) => {
      try {
        const renewed = await api.accounts.reauthenticate(account.id);
        toast(
          renewed
            ? t('feed.signedIn', { provider: providerName(t, account.provider) })
            : t('feed.signInCancelled'),
        );
      } catch (error) {
        reportFailure(error);
      } finally {
        refresh();
      }
    },
    [refresh, t],
  );

  const remove = useCallback(
    async (account: Account) => {
      try {
        await api.accounts.remove(account.id);
        toast(t('settings.accountRemoved', { name: account.label }));
      } catch (error) {
        reportFailure(error);
      } finally {
        refresh();
      }
    },
    [refresh, t],
  );

  return { rename, reauthenticate, remove };
}
