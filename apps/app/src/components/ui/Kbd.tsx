import type { ReactNode } from 'react';

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="border-border-strong text-fg-muted bg-surface inline-flex min-w-5 items-center justify-center rounded border px-1 font-mono text-[0.7rem] leading-4">
      {children}
    </kbd>
  );
}
