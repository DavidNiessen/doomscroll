import { useTranslation } from 'react-i18next';

import { Dialog } from '@/components/ui/Dialog';
import { Kbd } from '@/components/ui/Kbd';
import { modKey } from '@/features/shell/keys';
import { useUi } from '@/stores/ui';

import { type Shortcut, SHORTCUTS } from './shortcuts';

const GROUPS: readonly Shortcut['group'][] = ['navigation', 'playback', 'app'];

export function ShortcutsDialog() {
  const { t } = useTranslation();
  const closeDialog = useUi((state) => state.closeDialog);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeDialog();
      }}
      title={t('shortcuts.title')}
      size="lg"
    >
      <div className="grid gap-6 sm:grid-cols-2">
        {GROUPS.map((group) => (
          <section key={group}>
            <h3 className="text-fg-subtle mb-2 text-xs font-semibold tracking-wide uppercase">
              {t(`shortcuts.groups.${group}`)}
            </h3>
            <dl className="flex flex-col gap-1.5">
              {SHORTCUTS.filter((shortcut) => shortcut.group === group && !shortcut.hidden).map(
                (shortcut) => (
                  <div key={shortcut.action} className="flex items-center justify-between gap-4">
                    <dt className="text-sm">{t(shortcut.label)}</dt>
                    <dd className="flex shrink-0 gap-1">
                      {shortcut.keys.map((key) => (
                        <Kbd key={key}>{key === 'mod' ? modKey().trim() : key}</Kbd>
                      ))}
                    </dd>
                  </div>
                ),
              )}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
