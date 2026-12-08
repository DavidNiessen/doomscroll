import type { ReactNode } from 'react';

/** A labelled settings row: label and hint on the left, control on the right. */
export function Field({
  label,
  hint,
  htmlFor,
  children,
  stacked = false,
}: {
  label: string;
  hint?: string | undefined;
  htmlFor?: string;
  children: ReactNode;
  stacked?: boolean;
}) {
  return (
    <div
      className={
        stacked
          ? 'flex flex-col gap-2 py-3'
          : 'flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3'
      }
    >
      <div className="min-w-0 flex-1">
        <label htmlFor={htmlFor} className="text-sm font-medium">
          {label}
        </label>
        {hint && <p className="text-fg-muted mt-0.5 text-xs">{hint}</p>}
      </div>
      {children}
    </div>
  );
}
