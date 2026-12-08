import { type SyntheticEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';

/** Names a new collection or renames one. */
export function CollectionDialog({
  open,
  onOpenChange,
  title,
  initialName = '',
  submitLabel,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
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
  initialName,
  submitLabel,
  onCancel,
  onSubmit,
}: {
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
        <span className="text-sm font-medium">{t('library.collectionName')}</span>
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
