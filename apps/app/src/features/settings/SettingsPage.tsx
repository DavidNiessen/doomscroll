import { getRouteApi, Link } from '@tanstack/react-router';
import {
  ChevronLeft,
  ChevronRight,
  Filter,
  HardDrive,
  HeartPulse,
  Info,
  Keyboard,
  type LucideIcon,
  Palette,
  Play,
  Rows3,
  Shield,
  UserRound,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';

import { Page } from '@/components/layout/Page';
import { cn } from '@/components/ui/cn';
import { IconButton } from '@/components/ui/IconButton';

import { SETTINGS_SECTIONS, type SettingsSection } from './sections';
import { AboutSection } from './sections/AboutSection';
import { AccountsSection } from './sections/AccountsSection';
import { AppearanceSection } from './sections/AppearanceSection';
import { FeedsSection } from './sections/FeedsSection';
import { FiltersSection } from './sections/FiltersSection';
import { PlaybackSection } from './sections/PlaybackSection';
import { PrivacySection } from './sections/PrivacySection';
import { ShortcutsSection } from './sections/ShortcutsSection';
import { StorageSection } from './sections/StorageSection';
import { WellbeingSection } from './sections/WellbeingSection';

const route = getRouteApi('/shell/settings');

const SECTIONS: Record<SettingsSection, { icon: LucideIcon; component: ComponentType }> = {
  appearance: { icon: Palette, component: AppearanceSection },
  playback: { icon: Play, component: PlaybackSection },
  shortcuts: { icon: Keyboard, component: ShortcutsSection },
  feeds: { icon: Rows3, component: FeedsSection },
  filters: { icon: Filter, component: FiltersSection },
  accounts: { icon: UserRound, component: AccountsSection },
  wellbeing: { icon: HeartPulse, component: WellbeingSection },
  privacy: { icon: Shield, component: PrivacySection },
  storage: { icon: HardDrive, component: StorageSection },
  about: { icon: Info, component: AboutSection },
};

/**
 * Every setting, by section. Wide screens show the section list beside
 * the chosen section; phones show the list, then one section at a time.
 */
export function SettingsPage() {
  const { t } = useTranslation();
  const { section } = route.useSearch();
  const shown = section ?? 'appearance';
  const Section = SECTIONS[shown].component;

  return (
    <Page
      title={t('settings.title')}
      leading={
        section && (
          <Link to="/settings" className="md:hidden" aria-label={t('common.back')}>
            <IconButton label={t('common.back')} size="sm" tooltip={false} tabIndex={-1}>
              <ChevronLeft />
            </IconButton>
          </Link>
        )
      }
    >
      <div className="md:grid md:grid-cols-[12rem_minmax(0,1fr)] md:gap-10">
        {/* Sticks exactly where it rests (below the page header and the
            page padding), so it never jumps when the page scrolls. */}
        <nav
          aria-label={t('settings.title')}
          className={cn(
            'md:sticky md:top-[calc(4.5rem+1px)] md:self-start',
            section && 'max-md:hidden',
          )}
        >
          <ul className="max-md:border-border max-md:divide-border flex flex-col gap-0.5 max-md:divide-y max-md:overflow-hidden max-md:rounded-lg max-md:border">
            {SETTINGS_SECTIONS.map((id) => {
              const Icon = SECTIONS[id].icon;
              const active = id === shown;
              return (
                <li key={id}>
                  <Link
                    to="/settings"
                    search={{ section: id }}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'flex items-center gap-3 px-3 text-sm transition-colors max-md:h-12 md:h-9 md:rounded-md',
                      'hover:bg-surface-hover',
                      active
                        ? 'md:bg-surface-active md:text-fg md:font-medium'
                        : 'md:text-fg-muted',
                    )}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden />
                    <span className="flex-1">{t(`settings.sections.${id}`)}</span>
                    <ChevronRight className="text-fg-subtle size-4 md:hidden" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className={cn('max-w-2xl min-w-0', !section && 'max-md:hidden')}>
          <h2 className="font-display mb-4 text-lg font-semibold">
            {t(`settings.sections.${shown}`)}
          </h2>
          <Section />
        </div>
      </div>
    </Page>
  );
}
