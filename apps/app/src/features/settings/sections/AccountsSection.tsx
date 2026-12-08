import { LogIn, MoreHorizontal, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { IconButton } from '@/components/ui/IconButton';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/Menu';
import { NameDialog } from '@/components/ui/NameDialog';
import { ProviderBadge } from '@/components/ui/ProviderBadge';
import { Spinner } from '@/components/ui/Spinner';
import { useAccountActions } from '@/features/accounts/useAccountActions';
import { useSignIn } from '@/features/accounts/useSignIn';
import type { Account } from '@/lib/bindings/Account';
import { relativeTime } from '@/lib/format';
import { providerName } from '@/lib/labels';
import { useAccounts, useProviders } from '@/lib/queries';

import { SettingsGroup } from '../controls';

type Pending = { kind: 'rename' | 'remove'; account: Account } | null;

export function AccountsSection() {
  const { t } = useTranslation();
  const accounts = useAccounts();
  const providers = useProviders();
  const signIn = useSignIn();
  const actions = useAccountActions();
  const [pending, setPending] = useState<Pending>(null);
  const list = accounts.data ?? [];

  return (
    <>
      <SettingsGroup description={t('settings.accountsHint')}>
        {accounts.isPending ? (
          <div className="grid place-items-center py-6">
            <Spinner label={t('app.loading')} />
          </div>
        ) : list.length === 0 ? (
          <p className="text-fg-muted py-4 text-sm">{t('settings.noAccounts')}</p>
        ) : (
          <ul className="divide-border divide-y">
            {list.map((account) => (
              <AccountRow
                key={account.id}
                account={account}
                onRename={() => {
                  setPending({ kind: 'rename', account });
                }}
                onReauthenticate={() => void actions.reauthenticate(account)}
                onRemove={() => {
                  setPending({ kind: 'remove', account });
                }}
              />
            ))}
          </ul>
        )}
      </SettingsGroup>
      <SettingsGroup title={t('settings.addAccount')}>
        <div className="flex flex-wrap gap-2 py-3">
          {(providers.data ?? []).map((provider) => (
            <Button
              key={provider.id}
              disabled={signIn.isPending}
              onClick={() => {
                signIn.mutate(provider.id);
              }}
            >
              {signIn.isPending && signIn.variables === provider.id ? (
                <Spinner className="size-4" />
              ) : (
                <LogIn className="size-4" />
              )}
              {t('settings.signIn', { provider: providerName(t, provider.id) })}
            </Button>
          ))}
        </div>
      </SettingsGroup>

      <NameDialog
        open={pending?.kind === 'rename'}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
        title={t('settings.renameAccount')}
        label={t('settings.accountName')}
        initialName={pending?.account.label ?? ''}
        submitLabel={t('common.rename')}
        onSubmit={async (label) => (pending ? actions.rename(pending.account, label) : false)}
      />
      <ConfirmDialog
        open={pending?.kind === 'remove'}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
        title={t('settings.removeAccount')}
        body={t('settings.removeAccountConfirm', { name: pending?.account.label ?? '' })}
        confirmLabel={t('common.remove')}
        onConfirm={() => {
          if (pending) void actions.remove(pending.account);
          setPending(null);
        }}
      />
    </>
  );
}

function AccountRow({
  account,
  onRename,
  onReauthenticate,
  onRemove,
}: {
  account: Account;
  onRename: () => void;
  onReauthenticate: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const expired = account.status === 'expired';
  return (
    <li className="flex items-center gap-3 py-3">
      {account.avatarUrl ? (
        <img src={account.avatarUrl} alt="" className="size-9 shrink-0 rounded-full object-cover" />
      ) : (
        <span className="bg-surface-active text-fg-muted grid size-9 shrink-0 place-items-center rounded-full text-sm font-semibold uppercase">
          {account.label.slice(0, 1)}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{account.label}</span>
          {expired && (
            <span className="bg-danger-muted text-danger rounded px-1.5 py-0.5 text-[11px] font-medium">
              {t('settings.expired')}
            </span>
          )}
        </div>
        <div className="text-fg-muted flex flex-wrap items-center gap-x-2 text-xs">
          <ProviderBadge provider={account.provider} />
          {account.handle && <span>@{account.handle}</span>}
          {account.lastUsedAt !== undefined && (
            <span>{t('settings.lastUsed', { when: relativeTime(account.lastUsedAt) })}</span>
          )}
        </div>
      </div>
      {expired && (
        <Button size="sm" onClick={onReauthenticate}>
          {t('settings.reauthenticate')}
        </Button>
      )}
      <Menu>
        <MenuTrigger asChild>
          <IconButton label={t('common.more')} size="sm" tooltip={false}>
            <MoreHorizontal />
          </IconButton>
        </MenuTrigger>
        <MenuContent>
          <MenuItem icon={<Pencil />} onSelect={onRename}>
            {t('common.rename')}
          </MenuItem>
          <MenuItem icon={<RefreshCw />} onSelect={onReauthenticate}>
            {t('settings.reauthenticate')}
          </MenuItem>
          <MenuItem icon={<Trash2 />} danger onSelect={onRemove}>
            {t('settings.removeAccount')}
          </MenuItem>
        </MenuContent>
      </Menu>
    </li>
  );
}
