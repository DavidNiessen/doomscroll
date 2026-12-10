import { Keyboard, Plus, RotateCcw, X } from 'lucide-react';
import { type KeyboardEvent, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Field } from '@/components/ui/Field';
import { IconButton } from '@/components/ui/IconButton';
import { Kbd } from '@/components/ui/Kbd';
import { modKey } from '@/features/shell/keys';
import {
  addKey,
  CONFIGURABLE,
  type CustomBindings,
  holderOf,
  isCustomized,
  keysOf,
  type Recorded,
  recordKey,
  type Rejection,
  removeKey,
  resetKeys,
  resolveKeymap,
} from '@/features/shortcuts/keymap';
import {
  bindingKeys,
  type KeyBinding,
  type Keymap,
  type Shortcut,
  type ShortcutGroup,
} from '@/features/shortcuts/shortcuts';
import { useCustomBindings, useKeymap, useShortcutHints } from '@/features/shortcuts/useKeymap';
import { toast } from '@/stores/toasts';
import { useUi } from '@/stores/ui';

import { SettingsGroup } from '../controls';
import { useUpdateSettings } from '../useUpdateSettings';

const GROUPS: readonly ShortcutGroup[] = ['videos', 'feeds', 'playback', 'app'];

type Edit = (custom: CustomBindings, keymap: Keymap) => CustomBindings;

/** Changes the saved keys from the latest settings. */
function useEditKeys(): (edit: Edit) => void {
  const update = useUpdateSettings();
  return (edit) => {
    update((settings) => {
      const custom = settings.shortcuts.bindings;
      const bindings = edit(custom, resolveKeymap(custom));
      return { ...settings, shortcuts: { ...settings.shortcuts, bindings } };
    });
  };
}

/** Every action's keys, by group, to change one at a time. */
export function ShortcutsSection() {
  const { t } = useTranslation();
  const custom = useCustomBindings();
  const keymap = useKeymap();
  const hint = useShortcutHints();
  const editKeys = useEditKeys();
  const openDialog = useUi((state) => state.openDialog);
  const [confirmReset, setConfirmReset] = useState(false);
  const helpKeys = hint('help');

  return (
    <>
      <p className="text-fg-muted mb-4 max-w-prose text-sm">{t('keymap.intro')}</p>
      <SettingsGroup>
        <Field
          label={t('settings.shortcuts')}
          hint={
            helpKeys
              ? t('settings.shortcutsHint', { keys: helpKeys })
              : t('settings.shortcutsHintNoKey')
          }
        >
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
      {GROUPS.map((group) => (
        <SettingsGroup
          key={group}
          title={t(`shortcuts.groups.${group}`)}
          {...(group === 'feeds' ? { description: t('keymap.digits') } : {})}
        >
          {CONFIGURABLE.filter((shortcut) => shortcut.group === group).map((shortcut) => (
            <ShortcutRow
              key={shortcut.action}
              shortcut={shortcut}
              keymap={keymap}
              customized={isCustomized(custom, shortcut.action)}
              onEdit={editKeys}
            />
          ))}
        </SettingsGroup>
      ))}
      <SettingsGroup>
        <Field label={t('keymap.resetAll')} hint={t('keymap.resetAllHint')}>
          <Button
            size="sm"
            variant="danger"
            disabled={Object.keys(custom).length === 0}
            onClick={() => {
              setConfirmReset(true);
            }}
          >
            <RotateCcw className="size-4" />
            {t('keymap.resetAll')}
          </Button>
        </Field>
      </SettingsGroup>
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title={t('keymap.resetAll')}
        body={t('keymap.resetAllConfirm')}
        confirmLabel={t('keymap.resetAll')}
        onConfirm={() => {
          editKeys(() => ({}));
          setConfirmReset(false);
          toast({ message: t('keymap.resetDone') });
        }}
      />
    </>
  );
}

/** What the row says under its keys while or after recording one. */
type Notice =
  | { kind: 'recording' }
  | { kind: 'rejected'; reason: Rejection }
  | { kind: 'conflict'; binding: KeyBinding; holder: Shortcut };

function ShortcutRow({
  shortcut,
  keymap,
  customized,
  onEdit,
}: {
  shortcut: Shortcut;
  keymap: Keymap;
  customized: boolean;
  onEdit: (edit: Edit) => void;
}) {
  const { t } = useTranslation();
  const noticeId = useId();
  const [notice, setNotice] = useState<Notice | null>(null);
  // A key recorded on the button must not also press it (Space clicks on key up).
  const swallow = useRef(false);
  const mod = modKey().trim();
  const { action } = shortcut;
  const name = t(shortcut.name ?? shortcut.label);
  const keys = keysOf(keymap, action);
  const recording = notice?.kind === 'recording' || notice?.kind === 'rejected';
  const spell = (binding: KeyBinding) => bindingKeys(binding, mod).join(' ');

  const take = (binding: KeyBinding) => {
    setNotice(null);
    onEdit((custom, current) => addKey(custom, current, action, binding));
  };

  const onRecord = (recorded: Recorded) => {
    if ('rejected' in recorded) {
      setNotice({ kind: 'rejected', reason: recorded.rejected });
      return;
    }
    const { binding } = recorded;
    const holder = holderOf(keymap, binding, action);
    if (holder) setNotice({ kind: 'conflict', binding, holder });
    else take(binding);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return;
    // Tab leaves the button, which stops recording, like everywhere else.
    if (event.key === 'Tab') return;
    // The key is for this row alone, not a shortcut or the button.
    event.preventDefault();
    event.stopPropagation();
    swallow.current = true;
    const plain = !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;
    if (event.key === 'Escape' && plain) {
      setNotice(null);
      return;
    }
    const recorded = recordKey(event.nativeEvent);
    if (recorded) onRecord(recorded);
  };

  return (
    <div className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <span className="min-w-40 flex-1 text-sm font-medium">{name}</span>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {keys.length === 0 && <span className="text-fg-subtle text-xs">{t('keymap.none')}</span>}
          {keys.map((binding) => (
            <span
              key={spell(binding)}
              className="border-border bg-surface inline-flex items-center gap-0.5 rounded-md border py-0.5 ps-1.5"
            >
              {bindingKeys(binding, mod).map((label) => (
                <Kbd key={label}>{label}</Kbd>
              ))}
              <IconButton
                label={t('keymap.remove', { keys: spell(binding), action: name })}
                size="sm"
                className="size-6"
                onClick={() => {
                  onEdit((custom, current) => removeKey(custom, current, action, binding));
                }}
              >
                <X />
              </IconButton>
            </span>
          ))}
          <Button
            size="sm"
            variant="ghost"
            aria-label={recording ? undefined : t('keymap.addFor', { action: name })}
            aria-describedby={notice ? noticeId : undefined}
            aria-pressed={recording}
            className={cn('h-7 px-2', recording && 'ring-accent text-fg ring-2')}
            onClick={() => {
              if (swallow.current) {
                swallow.current = false;
                return;
              }
              setNotice(recording ? null : { kind: 'recording' });
            }}
            onKeyDown={onKeyDown}
            onKeyUp={(event) => {
              if (!swallow.current) return;
              swallow.current = false;
              event.preventDefault();
            }}
            onBlur={() => {
              if (recording) setNotice(null);
            }}
          >
            {!recording && <Plus className="size-4" />}
            {recording ? t('keymap.recording') : t('keymap.add')}
          </Button>
          {customized && (
            <IconButton
              label={t('keymap.reset', { action: name })}
              size="sm"
              className="size-7"
              onClick={() => {
                setNotice(null);
                onEdit((custom) => resetKeys(custom, action));
              }}
            >
              <RotateCcw />
            </IconButton>
          )}
        </div>
      </div>
      <div id={noticeId} role="status" className="text-xs">
        {notice?.kind === 'recording' && (
          <p className="text-fg-muted mt-2">{t('keymap.recordingFor', { action: name })}</p>
        )}
        {notice?.kind === 'rejected' && (
          <p className="text-danger mt-2">{t(`keymap.rejected.${notice.reason}`, { mod })}</p>
        )}
        {notice?.kind === 'conflict' && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <p className="text-fg-muted">
              {t('keymap.conflict', {
                keys: spell(notice.binding),
                action: t(notice.holder.name ?? notice.holder.label),
              })}
            </p>
            <Button
              size="sm"
              className="h-7 px-2"
              onClick={() => {
                take(notice.binding);
              }}
            >
              {t('keymap.replace')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2"
              onClick={() => {
                setNotice(null);
              }}
            >
              {t('common.cancel')}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
