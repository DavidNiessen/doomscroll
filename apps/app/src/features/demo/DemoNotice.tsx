import { Download, FlaskConical, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { IconButton } from '@/components/ui/IconButton';

import { dismissNotice, DOWNLOAD_URL, IS_DEMO, noticeDismissed } from './demo';

/**
 * A strip above the app that says this is the demo: sample videos, and
 * nothing kept after a reload. It links to the download and can be closed
 * for the rest of the visit.
 */
export function DemoNotice() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(() => !noticeDismissed());
  if (!open) return null;

  return (
    <aside
      aria-label={t('demo.label')}
      className="border-border bg-accent-muted text-fg flex shrink-0 items-center gap-3 border-b py-1 pr-1 pl-3 text-sm"
    >
      <FlaskConical className="text-accent size-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1 truncate">
        <span className="font-medium sm:hidden">{t('demo.short')}</span>
        <span className="font-medium max-sm:hidden">{t('demo.title')}</span>{' '}
        <span className="text-fg-muted max-sm:hidden">{t('demo.text')}</span>
      </p>
      <a
        href={DOWNLOAD_URL}
        className="bg-accent text-fg-on-accent hover:bg-accent-hover flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
      >
        <Download className="size-3.5" aria-hidden="true" />
        {t('demo.download')}
      </a>
      <IconButton
        label={t('demo.close')}
        size="sm"
        tooltip={false}
        onClick={() => {
          dismissNotice();
          setOpen(false);
        }}
      >
        <X className="size-4" />
      </IconButton>
    </aside>
  );
}

/** The demo notice, in the demo build only. */
export function DemoBanner() {
  return IS_DEMO ? <DemoNotice /> : null;
}
