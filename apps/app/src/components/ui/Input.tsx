import type { InputHTMLAttributes, Ref } from 'react';

import { cn } from './cn';

export function Input({
  className,
  ref,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return (
    <input
      ref={ref}
      className={cn(
        'bg-surface border-border placeholder:text-fg-subtle focus:border-accent h-10 w-full rounded-md border px-3 text-sm outline-none',
        className,
      )}
      {...props}
    />
  );
}
