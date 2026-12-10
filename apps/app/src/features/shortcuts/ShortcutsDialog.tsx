import { Link } from '@tanstack/react-router';
import { Settings } from 'lucide-react';
import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';

import { Dialog } from '@/components/ui/Dialog';
import { Kbd } from '@/components/ui/Kbd';
import { modKey } from '@/features/shell/keys';
import { useUi } from '@/stores/ui';

import { bindingKeys, helpLines, type ShortcutGroup } from './shortcuts';
import { useKeymap } from './useKeymap';

const GROUPS: readonly ShortcutGroup[] = ['videos', 'feeds', 'playback', 'app'];

export function ShortcutsDialog() {
  const { t } = useTranslation();
  const closeDialog = useUi((state) => state.closeDialog);
  const mod = modKey().trim();
  const keymap = useKeymap();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeDialog();
      }}
      title={t('shortcuts.title')}
      size="lg"
      footer={
        <Link
          to="/settings"
          search={{ section: 'shortcuts' }}
          onClick={closeDialog}
          className="bg-surface text-fg hover:bg-surface-hover border-border inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-sm font-medium transition-colors"
        >
          <Settings className="size-4" aria-hidden />
          {t('keymap.change')}
        </Link>
      }
    >
      <div className="grid gap-x-8 gap-y-6 sm:grid-cols-2">
        {GROUPS.map((group) => (
          <section key={group}>
            <h3 className="text-fg-subtle mb-2 text-xs font-semibold tracking-wide uppercase">
              {t(`shortcuts.groups.${group}`)}
            </h3>
            <dl className="flex flex-col gap-1.5">
              {helpLines(group, keymap).map((line) => (
                <div key={line.label} className="flex items-start justify-between gap-4">
                  <dt className="min-w-0 flex-1 text-sm">{t(line.label)}</dt>
                  <dd className="flex max-w-[60%] flex-wrap justify-end gap-x-1.5 gap-y-1">
                    {line.bindings.map((binding, index) => (
                      <Fragment key={index}>
                        {index > 0 && (
                          <span className="text-fg-subtle text-xs" aria-hidden>
                            /
                          </span>
                        )}
                        <span className="flex gap-0.5">
                          {bindingKeys(binding, mod).map((name) => (
                            <Kbd key={name}>{name}</Kbd>
                          ))}
                        </span>
                      </Fragment>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
