import { useSuspenseQuery } from '@tanstack/react-query';
import { Keyboard } from 'lucide-react';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Segmented';
import { Select } from '@/components/ui/Select';
import type { AppSettings } from '@/lib/bindings/AppSettings';
import type { Theme } from '@/lib/bindings/Theme';
import { settingsQuery } from '@/lib/queries';
import { useUi } from '@/stores/ui';

import { SettingsGroup } from '../controls';
import { useUpdateSettings } from '../useUpdateSettings';

const THEMES: readonly Theme[] = ['system', 'light', 'dark', 'oled'];
const LANGUAGES = ['system', 'en', 'de'] as const;
type Language = (typeof LANGUAGES)[number];

function withLanguage(settings: AppSettings, language: Language): AppSettings {
  const next = { ...settings };
  if (language === 'system') delete next.language;
  else next.language = language;
  return next;
}

export function AppearanceSection() {
  const { t } = useTranslation();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const update = useUpdateSettings();
  const openDialog = useUi((state) => state.openDialog);
  const languageId = useId();
  const language: Language = LANGUAGES.find((code) => code === settings.language) ?? 'system';

  return (
    <>
      <SettingsGroup>
        <Field label={t('settings.theme')} stacked>
          <Segmented
            label={t('settings.theme')}
            value={settings.theme}
            options={THEMES.map((theme) => ({
              value: theme,
              label: t(`settings.themes.${theme}`),
            }))}
            onChange={(theme) => {
              update((current) => ({ ...current, theme }));
            }}
            className="flex w-full [&>*]:flex-1"
          />
        </Field>
        <Field label={t('settings.language')} htmlFor={languageId}>
          <Select
            id={languageId}
            className="w-44"
            value={language}
            options={LANGUAGES.map((code) => ({
              value: code,
              label: t(`settings.languages.${code}`),
            }))}
            onChange={(next) => {
              update((current) => withLanguage(current, next));
            }}
          />
        </Field>
      </SettingsGroup>
      <SettingsGroup>
        <Field label={t('settings.shortcuts')} hint={t('settings.shortcutsHint')}>
          <Button
            size="sm"
            onClick={() => {
              openDialog({ kind: 'shortcuts' });
            }}
          >
            <Keyboard className="size-4" />
            {t('settings.showShortcuts')}
          </Button>
        </Field>
      </SettingsGroup>
    </>
  );
}
