import { type SyntheticEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from './Button';
import { Dialog } from './Dialog';
import { Input } from './Input';

/** Asks for a name: for something new, or to rename something. */
export function NameDialog({
  open,
  onOpenChange,
  title,
  label,
  initialName = '',
  submitLabel,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Labels the text field. */
  label: string;
  initialName?: string;
  submitLabel: string;
  /** Resolves to whether the dialog may close. */
  onSubmit: (name: string) => Promise<boolean>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} size="sm">
      {/* Remounted per opening so it starts from `initialName`. */}
      {open && (
        <NameForm
          label={label}
          initialName={initialName}
          submitLabel={submitLabel}
          onCancel={() => {
            onOpenChange(false);
          }}
          onSubmit={async (name) => {
            if (await onSubmit(name)) onOpenChange(false);
          }}
        />
      )}
    </Dialog>
  );
}

function NameForm({
  label,
  initialName,
  submitLabel,
  onCancel,
  onSubmit,
}: {
  label: string;
  initialName: string;
  submitLabel: string;
  onCancel: () => void;
  onSubmit: (name: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initialName);
  const [pending, setPending] = useState(false);
  const valid = name.trim().length > 0;

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (!valid || pending) return;
    setPending(true);
    void onSubmit(name.trim()).finally(() => {
      setPending(false);
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <label className="flex flex-col gap-2">
        <span className="text-sm font-medium">{label}</span>
        <Input
          value={name}
          maxLength={60}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </label>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={!valid || pending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
