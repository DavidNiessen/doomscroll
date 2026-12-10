import { cn } from '@/components/ui/cn';

import { DRAG_REGION } from './titleBar';

/**
 * Title bar room at the top of a screen without a header, such as
 * onboarding: as tall as the headers, and it moves the window. Only there
 * while the app draws the title bar.
 */
export function TitleBarSpace({ className }: { className?: string }) {
  return (
    <div
      {...DRAG_REGION}
      aria-hidden
      className={cn('chrome:block hidden h-14 shrink-0', className)}
    />
  );
}
