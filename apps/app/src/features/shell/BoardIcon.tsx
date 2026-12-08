import { cn } from '@/components/ui/cn';
import type { Board } from '@/lib/bindings/Board';

/** The board's emoji, or its initial on a tinted square. */
export function BoardIcon({
  board,
  className,
}: {
  board: Pick<Board, 'icon' | 'name'>;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'bg-surface-active grid size-7 shrink-0 place-items-center rounded-md text-sm font-semibold',
        className,
      )}
    >
      {board.icon ?? (Array.from(board.name.trim())[0] ?? '·').toUpperCase()}
    </span>
  );
}
