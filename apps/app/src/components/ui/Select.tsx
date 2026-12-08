import { ChevronDown } from 'lucide-react';
import type { SelectHTMLAttributes } from 'react';

import { cn } from './cn';

export interface Option<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}

/** A styled native select: accessible and right at home on mobile. */
export function Select<T extends string>({
  value,
  onChange,
  options,
  className,
  ...props
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'> & {
  value: T;
  onChange: (value: T) => void;
  options: readonly Option<T>[];
}) {
  return (
    <div className={cn('relative', className)}>
      <select
        value={value}
        onChange={(event) => {
          onChange(event.target.value as T);
        }}
        className="bg-surface border-border hover:bg-surface-hover h-10 w-full appearance-none rounded-md border pr-9 pl-3 text-sm"
        {...props}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown className="text-fg-muted pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2" />
    </div>
  );
}
