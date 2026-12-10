import { useSuspenseQuery } from '@tanstack/react-query';
import { LogIn } from 'lucide-react';
import { type SyntheticEvent, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';
import { ProviderBadge } from '@/components/ui/ProviderBadge';
import { Segmented } from '@/components/ui/Segmented';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import { useSignIn } from '@/features/accounts/useSignIn';
import type { AccountId } from '@/lib/bindings/AccountId';
import type { Feed } from '@/lib/bindings/Feed';
import type { FeedOptions } from '@/lib/bindings/FeedOptions';
import type { NewFeed } from '@/lib/bindings/NewFeed';
import type { ProviderId } from '@/lib/bindings/ProviderId';
import type { SourceKind } from '@/lib/bindings/SourceKind';
import { duration } from '@/lib/format';
import { toIpcError } from '@/lib/ipc';
import { providerName } from '@/lib/labels';
import { boardsQuery, providersQuery, useAccounts } from '@/lib/queries';
import { longestChoices, shortestChoices } from '@/lib/videoLength';
import { toast } from '@/stores/toasts';
import { useUi } from '@/stores/ui';

import { useAddFeed, useUpdateFeed } from './mutations';
import { buildSource, sourceValue } from './source';

const SPEEDS = ['0.75', '1', '1.25', '1.5', '2'] as const;
/** The select value for "any length". */
const ANY = 'any';

interface FormState {
  provider: ProviderId;
  kind: SourceKind;
  value: string;
  accountId: AccountId | null;
  title: string;
  incognito: boolean;
  hideWatched: boolean;
  /** Shortest and longest video, in seconds. */
  minDuration: number | undefined;
  maxDuration: number | undefined;
  autoAdvance: 'default' | 'on' | 'off';
  speed: 'default' | (typeof SPEEDS)[number];
  wide: boolean;
}

function initialState(feed: Feed | undefined): FormState {
  if (!feed) {
    return {
      provider: 'tiktok',
      kind: 'forYou',
      value: '',
      accountId: null,
      title: '',
      incognito: false,
      hideWatched: false,
      minDuration: undefined,
      maxDuration: undefined,
      autoAdvance: 'default',
      speed: 'default',
      wide: false,
    };
  }
  const rate = feed.options.playbackRate;
  const speed = SPEEDS.find((candidate) => Number(candidate) === rate);
  return {
    provider: feed.provider,
    kind: feed.source.kind,
    value: sourceValue(feed.source),
    accountId: feed.accountId ?? null,
    title: feed.title ?? '',
    incognito: feed.options.incognito,
    hideWatched: feed.options.hideWatched,
    minDuration: feed.options.minDurationSecs,
    maxDuration: feed.options.maxDurationSecs,
    autoAdvance:
      feed.options.autoAdvance === undefined ? 'default' : feed.options.autoAdvance ? 'on' : 'off',
    speed: speed ?? 'default',
    wide: (feed.options.width ?? 1) > 1,
  };
}

/** A choice of video length, in seconds, or any length. */
function LengthField({
  id,
  label,
  value,
  choices,
  onChange,
}: {
  id: string;
  label: string;
  value: number | undefined;
  choices: readonly number[];
  onChange: (value: number | undefined) => void;
}) {
  const { t } = useTranslation();
  return (
    <Field label={label} htmlFor={id}>
      <Select<string>
        id={id}
        value={value === undefined ? ANY : String(value)}
        onChange={(next) => {
          onChange(next === ANY ? undefined : Number(next));
        }}
        options={[
          { value: ANY, label: t('feed.anyLength') },
          ...choices.map((seconds) => ({
            value: String(seconds),
            label: duration(seconds * 1000),
          })),
        ]}
        className="min-w-40"
      />
    </Field>
  );
}

function FeedForm({
  boardId,
  feed,
  onDone,
}: {
  boardId: string;
  feed: Feed | undefined;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { data: providers } = useSuspenseQuery(providersQuery);
  const { data: accounts = [] } = useAccounts();
  const signIn = useSignIn();
  const add = useAddFeed();
  const update = useUpdateFeed();
  const [form, setForm] = useState<FormState>(() => initialState(feed));
  const [touched, setTouched] = useState(false);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const descriptor = providers.find((provider) => provider.id === form.provider);
  const sources = descriptor?.sources ?? [];
  const support = sources.find((source) => source.kind === form.kind);
  const providerAccounts = accounts.filter((account) => account.provider === form.provider);
  const needsAccount = support?.auth === 'required';
  const source = buildSource(form.kind, form.value);
  const valid = source !== null && support !== undefined && (!needsAccount || form.accountId);
  const pending = add.isPending || update.isPending;

  const chooseProvider = (provider: ProviderId) => {
    const next = providers.find((candidate) => candidate.id === provider);
    const kinds = next?.sources.map((candidate) => candidate.kind) ?? [];
    setForm((current) => ({
      ...current,
      provider,
      kind: kinds.includes(current.kind) ? current.kind : (kinds[0] ?? 'forYou'),
      accountId: accounts.find((account) => account.provider === provider)?.id ?? null,
    }));
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!valid) return;
    const options: FeedOptions = {
      incognito: form.incognito,
      hideWatched: form.hideWatched,
      ...(form.minDuration === undefined ? {} : { minDurationSecs: form.minDuration }),
      ...(form.maxDuration === undefined ? {} : { maxDurationSecs: form.maxDuration }),
      ...(form.autoAdvance === 'default' ? {} : { autoAdvance: form.autoAdvance === 'on' }),
      ...(form.speed === 'default' ? {} : { playbackRate: Number(form.speed) }),
      ...(form.wide ? { width: 1.5 } : {}),
    };
    const payload: NewFeed = {
      provider: form.provider,
      source,
      options,
      ...(form.accountId ? { accountId: form.accountId } : {}),
      ...(form.title.trim() ? { title: form.title.trim() } : {}),
    };
    const onError = (error: unknown) => {
      toast({ message: toIpcError(error).message, tone: 'danger' });
    };
    if (feed) {
      update.mutate(
        { id: feed.id, feed: payload },
        {
          onSuccess: () => {
            toast(t('feed.saved'));
            onDone();
          },
          onError,
        },
      );
    } else {
      add.mutate(
        { boardId, feed: payload },
        {
          onSuccess: () => {
            toast(t('feed.added'));
            onDone();
          },
          onError,
        },
      );
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">{t('feed.provider')}</legend>
        <div className="grid grid-cols-3 gap-2" role="radiogroup">
          {providers.map((provider) => (
            <button
              key={provider.id}
              type="button"
              role="radio"
              aria-checked={form.provider === provider.id}
              onClick={() => {
                chooseProvider(provider.id);
              }}
              className={cn(
                'border-border hover:bg-surface-hover flex h-12 items-center justify-center rounded-lg border text-sm',
                form.provider === provider.id && 'border-accent bg-accent-muted',
              )}
            >
              <ProviderBadge provider={provider.id} className="text-sm" />
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-medium">{t('feed.source')}</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup">
          {sources.map((candidate) => (
            <button
              key={candidate.kind}
              type="button"
              role="radio"
              aria-checked={form.kind === candidate.kind}
              onClick={() => {
                set('kind', candidate.kind);
              }}
              className={cn(
                'border-border hover:bg-surface-hover flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm',
                form.kind === candidate.kind && 'border-accent bg-accent-muted',
              )}
            >
              {t(`sources.${candidate.kind}`)}
              {candidate.experimental && (
                <span className="text-warning text-[0.65rem] font-semibold uppercase">
                  {t('common.experimental')}
                </span>
              )}
            </button>
          ))}
        </div>
        {(form.kind === 'hashtag' || form.kind === 'creator' || form.kind === 'search') && (
          <div className="mt-3">
            <Input
              aria-label={t(`sources.${form.kind}`)}
              aria-invalid={touched && !source}
              value={form.value}
              placeholder={t(`sources.${form.kind}Placeholder`)}
              onChange={(event) => {
                set('value', event.target.value);
              }}
            />
            {touched && !source && (
              <p className="text-danger mt-1 text-xs">{t('feed.valueRequired')}</p>
            )}
          </div>
        )}
      </fieldset>

      <Field
        label={t('feed.account')}
        htmlFor={`${id}-account`}
        hint={needsAccount ? t('feed.needsAccount') : undefined}
      >
        <div className="flex items-center gap-2">
          <Select<string>
            id={`${id}-account`}
            value={form.accountId ?? ''}
            onChange={(value) => {
              set('accountId', value || null);
            }}
            options={[
              { value: '', label: t('feed.signedOut'), disabled: needsAccount },
              ...providerAccounts.map((account) => ({
                value: account.id,
                label:
                  account.status === 'expired'
                    ? `${account.label} (${t('settings.expired')})`
                    : account.label,
              })),
            ]}
            className="min-w-40"
          />
          <Button
            size="md"
            disabled={signIn.isPending}
            onClick={() => {
              signIn.mutate(form.provider, {
                onSuccess: (account) => {
                  if (account) set('accountId', account.id);
                },
              });
            }}
            title={t('feed.signInAction', { provider: providerName(t, form.provider) })}
          >
            <LogIn className="size-4" />
            <span className="sr-only sm:not-sr-only">{t('feed.errors.signIn')}</span>
          </Button>
        </div>
      </Field>
      {signIn.isPending && <p className="text-fg-muted -mt-3 text-xs">{t('feed.signingIn')}</p>}
      {touched && needsAccount && !form.accountId && (
        <p className="text-danger -mt-3 text-xs">{t('feed.signInFirst')}</p>
      )}

      <Field label={t('feed.title')} htmlFor={`${id}-title`}>
        <Input
          id={`${id}-title`}
          className="sm:max-w-56"
          value={form.title}
          maxLength={60}
          placeholder={t('feed.titlePlaceholder')}
          onChange={(event) => {
            set('title', event.target.value);
          }}
        />
      </Field>

      <div className="border-border divide-border divide-y border-t">
        <Field
          label={t('feed.incognito')}
          hint={t('feed.incognitoHint')}
          htmlFor={`${id}-incognito`}
        >
          <Switch
            id={`${id}-incognito`}
            checked={form.incognito}
            onCheckedChange={(value) => {
              set('incognito', value);
            }}
          />
        </Field>
        <Field
          label={t('feed.hideWatched')}
          hint={t('feed.hideWatchedHint')}
          htmlFor={`${id}-hide-watched`}
        >
          <Switch
            id={`${id}-hide-watched`}
            checked={form.hideWatched}
            onCheckedChange={(value) => {
              set('hideWatched', value);
            }}
          />
        </Field>
        <LengthField
          id={`${id}-shortest`}
          label={t('feed.minDuration')}
          value={form.minDuration}
          choices={shortestChoices(form.minDuration, form.maxDuration)}
          onChange={(value) => {
            set('minDuration', value);
          }}
        />
        <LengthField
          id={`${id}-longest`}
          label={t('feed.maxDuration')}
          value={form.maxDuration}
          choices={longestChoices(form.maxDuration, form.minDuration)}
          onChange={(value) => {
            set('maxDuration', value);
          }}
        />
        <Field label={t('feed.autoAdvance')} hint={t('feed.autoAdvanceHint')}>
          <Segmented
            label={t('feed.autoAdvance')}
            value={form.autoAdvance}
            onChange={(value) => {
              set('autoAdvance', value);
            }}
            options={[
              { value: 'default', label: t('feed.useDefault') },
              { value: 'on', label: t('common.on') },
              { value: 'off', label: t('common.off') },
            ]}
          />
        </Field>
        <Field label={t('feed.speed')} htmlFor={`${id}-speed`}>
          <Select
            id={`${id}-speed`}
            value={form.speed}
            onChange={(value) => {
              set('speed', value);
            }}
            options={[
              { value: 'default', label: t('feed.useDefault') },
              ...SPEEDS.map((speed) => ({ value: speed, label: `${speed}×` })),
            ]}
            className="min-w-40"
          />
        </Field>
        <Field label={t('feed.width')}>
          <Segmented
            label={t('feed.width')}
            value={form.wide ? 'wide' : 'normal'}
            onChange={(value) => {
              set('wide', value === 'wide');
            }}
            options={[
              { value: 'normal', label: t('feed.widths.normal') },
              { value: 'wide', label: t('feed.widths.wide') },
            ]}
          />
        </Field>
      </div>

      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={pending}>
          {feed ? t('common.save') : t('common.add')}
        </Button>
      </div>
    </form>
  );
}

/** Adds a feed to a board, or edits one (`feedId`). */
export function FeedDialog({ boardId, feedId }: { boardId: string; feedId?: string }) {
  const { t } = useTranslation();
  const closeDialog = useUi((state) => state.closeDialog);
  const { data: boards } = useSuspenseQuery(boardsQuery);
  const feed = boards
    .find((board) => board.id === boardId)
    ?.feeds.find((candidate) => candidate.id === feedId);
  if (feedId && !feed) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeDialog();
      }}
      title={feed ? t('feed.edit') : t('feed.add')}
    >
      <FeedForm boardId={boardId} feed={feed} onDone={closeDialog} />
    </Dialog>
  );
}
