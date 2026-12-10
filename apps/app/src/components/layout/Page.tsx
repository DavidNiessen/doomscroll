import { type ReactNode, useState } from 'react';

import { DRAG_REGION } from '@/components/layout/titleBar';
import { cn } from '@/components/ui/cn';

import { PageScrollRoot } from './pageScroll';

/**
 * A scrolling page with a sticky header: a title, actions on the right and
 * an optional toolbar row (search, tabs) under them.
 */
export function Page({
  title,
  leading,
  actions,
  toolbar,
  children,
  className,
}: {
  title: string;
  /** Before the title, e.g. a back button. */
  leading?: ReactNode;
  actions?: ReactNode;
  toolbar?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  return (
    <div ref={setRoot} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <header
        {...DRAG_REGION}
        className="bg-bg/85 border-border sticky top-0 z-10 border-b px-(--gutter) pt-[env(safe-area-inset-top)] backdrop-blur-lg [--gutter:1rem] md:[--gutter:1.5rem]"
      >
        <div className="clear-chrome-6xl mx-auto flex h-14 max-w-6xl items-center gap-2">
          {leading}
          <h1 className="font-display min-w-0 truncate text-xl font-semibold">{title}</h1>
          {actions && <div className="ms-auto flex shrink-0 items-center gap-1">{actions}</div>}
        </div>
        {toolbar && <div className="mx-auto max-w-6xl pb-3">{toolbar}</div>}
      </header>
      <PageScrollRoot value={root}>
        <div className={cn('mx-auto max-w-6xl px-4 py-4 md:px-6', className)}>{children}</div>
      </PageScrollRoot>
    </div>
  );
}
