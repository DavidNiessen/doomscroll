import { type ReactNode, useId } from 'react';

import { Field } from '@/components/ui/Field';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';

/** A titled card of settings rows. */
export function SettingsGroup({
  title,
  description,
  children,
}: {
  title?: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="mb-8 last:mb-0">
      {title && <h2 className="font-display mb-1 text-base font-semibold">{title}</h2>}
      {description && <p className="text-fg-muted mb-3 max-w-prose text-sm">{description}</p>}
      <div className="border-border bg-surface/40 divide-border divide-y rounded-lg border px-4">
        {children}
      </div>
    </section>
  );
}

export function SwitchField({
  label,
  hint,
  checked,
  onCheckedChange,
}: {
  label: string;
  hint?: string | undefined;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <Field label={label} hint={hint} htmlFor={id}>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </Field>
  );
}

const NONE = 'none';

/** A choice between a few numbers, or none ("Off", "Any", "Forever"). */
export function NumberField({
  label,
  hint,
  value,
  choices,
  format,
  noneLabel,
  onChange,
}: {
  label: string;
  hint?: string | undefined;
  value: number | undefined;
  choices: readonly number[];
  format: (value: number) => string;
  /** Offers "no value" under this label. */
  noneLabel?: string;
  onChange: (value: number | undefined) => void;
}) {
  const id = useId();
  // Keep a value set elsewhere (e.g. an older version) selectable.
  const values = value === undefined || choices.includes(value) ? choices : [...choices, value];
  const options = [
    ...(noneLabel === undefined ? [] : [{ value: NONE, label: noneLabel }]),
    ...[...values]
      .sort((a, b) => a - b)
      .map((choice) => ({
        value: String(choice),
        label: format(choice),
      })),
  ];
  return (
    <Field label={label} hint={hint} htmlFor={id}>
      <Select
        id={id}
        className="w-44"
        value={value === undefined ? NONE : String(value)}
        options={options}
        onChange={(next) => {
          onChange(next === NONE ? undefined : Number(next));
        }}
      />
    </Field>
  );
}
