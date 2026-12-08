import { BookOpen, Bug, Code2, Globe, Scale } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { Logo } from '@/components/ui/Logo';
import { UpdatesGroup } from '@/features/updates/UpdatesGroup';
import { api } from '@/lib/api';
import { DOCS_URL, LICENSE_URL, NEW_ISSUE_URL, REPOSITORY_URL, WEBSITE_URL } from '@/lib/links';
import { useAppInfo } from '@/lib/queries';

import { SettingsGroup } from '../controls';

function ExternalLink({
  href,
  icon,
  children,
}: {
  href: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <li>
      <button
        type="button"
        className="hover:bg-surface-hover -mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 py-2.5 text-start text-sm [&_svg]:size-4"
        onClick={() => {
          void api.openInBrowser(href);
        }}
      >
        <span className="text-fg-muted">{icon}</span>
        {children}
      </button>
    </li>
  );
}

const PLATFORMS: Record<string, string> = {
  macos: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
  android: 'Android',
  ios: 'iOS',
};

export function AboutSection() {
  const { t } = useTranslation();
  const info = useAppInfo();
  return (
    <>
      <div className="mb-8 flex items-center gap-4">
        <Logo className="size-14 rounded-xl" />
        <div>
          <p className="font-display text-xl font-semibold">{t('app.name')}</p>
          <p className="text-fg-muted text-sm">
            {info.data
              ? `${t('settings.version', { version: info.data.version })} · ${
                  PLATFORMS[info.data.platform] ?? info.data.platform
                }`
              : '…'}
          </p>
          <p className="text-fg-muted text-sm">{t('app.tagline')}</p>
        </div>
      </div>
      {info.data?.updates && <UpdatesGroup version={info.data.version} />}
      <SettingsGroup>
        <ul className="py-1">
          <ExternalLink href={WEBSITE_URL} icon={<Globe />}>
            {t('settings.website')}
          </ExternalLink>
          <ExternalLink href={DOCS_URL} icon={<BookOpen />}>
            {t('settings.docs')}
          </ExternalLink>
          <ExternalLink href={REPOSITORY_URL} icon={<Code2 />}>
            {t('settings.sourceCode')}
          </ExternalLink>
          <ExternalLink href={NEW_ISSUE_URL} icon={<Bug />}>
            {t('settings.reportIssue')}
          </ExternalLink>
          <ExternalLink href={LICENSE_URL} icon={<Scale />}>
            {t('settings.license')}
          </ExternalLink>
        </ul>
      </SettingsGroup>
      <p className="text-fg-subtle max-w-prose text-xs">{t('settings.disclaimer')}</p>
    </>
  );
}
