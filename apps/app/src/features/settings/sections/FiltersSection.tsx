import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AtSign, Hash, Plus, Type, X } from 'lucide-react';
import { type SyntheticEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { Input } from '@/components/ui/Input';
import { ProviderBadge } from '@/components/ui/ProviderBadge';
import { Spinner } from '@/components/ui/Spinner';
import { matchesRule } from '@/features/feed/filterMatch';
import { useFeeds } from '@/features/feed/store';
import { api } from '@/lib/api';
import type { FilterRule } from '@/lib/bindings/FilterRule';
import type { FilterRuleKind } from '@/lib/bindings/FilterRuleKind';
import { toIpcError } from '@/lib/ipc';
import { keys, useFilters } from '@/lib/queries';
import { toast } from '@/stores/toasts';

import { SettingsGroup } from '../controls';
import { filterLabel, parseFilter } from '../filters';

const ICONS: Record<FilterRuleKind, typeof Hash> = {
  keyword: Type,
  hashtag: Hash,
  creator: AtSign,
};

function reportFailure(error: unknown): void {
  toast({ message: toIpcError(error).message, tone: 'danger' });
}

export function FiltersSection() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const filters = useFilters();
  const [text, setText] = useState('');
  const parsed = parseFilter(text);
  const duplicate =
    parsed !== null &&
    (filters.data ?? []).some(
      (rule) =>
        rule.kind === parsed.kind && rule.value.toLowerCase() === parsed.value.toLowerCase(),
    );

  const add = useMutation({
    mutationFn: ({ kind, value }: { kind: FilterRuleKind; value: string }) =>
      api.filters.add(kind, value),
    onSuccess: (rule) => {
      setText('');
      useFeeds.getState().removeWhere((item) => matchesRule(item, rule));
    },
    onError: reportFailure,
    onSettled: () => client.invalidateQueries({ queryKey: keys.filters }),
  });

  const remove = useMutation({
    mutationFn: (rule: FilterRule) => api.filters.remove(rule.id),
    onError: reportFailure,
    onSettled: () => client.invalidateQueries({ queryKey: keys.filters }),
  });

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (parsed && !duplicate) add.mutate(parsed);
  };

  const rules = [...(filters.data ?? [])].sort((a, b) => b.createdAt - a.createdAt);

  return (
    <SettingsGroup description={t('settings.filtersHint')}>
      <form onSubmit={submit} className="flex gap-2 py-3">
        <Input
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
          placeholder={t('settings.filterPlaceholder')}
          aria-label={t('settings.filterPlaceholder')}
          maxLength={100}
        />
        <Button type="submit" variant="primary" disabled={!parsed || duplicate || add.isPending}>
          <Plus className="size-4" />
          <span className="max-sm:sr-only">{t('common.add')}</span>
        </Button>
      </form>
      {parsed && (
        <p className="text-fg-muted -mt-1 pb-3 text-xs" aria-live="polite">
          {duplicate
            ? t('settings.filterExists')
            : t('settings.filterPreview', {
                kind: t(`settings.filterKinds.${parsed.kind}`),
                value: filterLabel(parsed),
              })}
        </p>
      )}
      {filters.isPending ? (
        <div className="grid place-items-center py-6">
          <Spinner label={t('app.loading')} />
        </div>
      ) : rules.length === 0 ? (
        <p className="text-fg-muted py-4 text-sm">{t('settings.noFilters')}</p>
      ) : (
        <ul aria-label={t('settings.sections.filters')} className="divide-border divide-y">
          {rules.map((rule) => {
            const Icon = ICONS[rule.kind];
            return (
              <li key={rule.id} className="flex items-center gap-3 py-2">
                <Icon
                  className="text-fg-subtle size-4 shrink-0"
                  aria-label={t(`settings.filterKinds.${rule.kind}`)}
                />
                <span className="min-w-0 flex-1 truncate text-sm">{filterLabel(rule)}</span>
                {rule.provider && (
                  <ProviderBadge provider={rule.provider} className="text-fg-muted" />
                )}
                <IconButton
                  label={t('settings.removeFilter', { value: filterLabel(rule) })}
                  size="sm"
                  disabled={remove.isPending && remove.variables.id === rule.id}
                  onClick={() => {
                    remove.mutate(rule);
                  }}
                >
                  <X />
                </IconButton>
              </li>
            );
          })}
        </ul>
      )}
    </SettingsGroup>
  );
}
