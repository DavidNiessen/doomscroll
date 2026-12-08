import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';

import { cn } from './cn';
import { Tooltip } from './Tooltip';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accessible name, also shown as a tooltip. */
  label: string;
  /** Keyboard shortcut shown in the tooltip. */
  shortcut?: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'ghost' | 'overlay' | 'solid';
  active?: boolean;
  tooltip?: boolean;
  children: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

const sizes = { sm: 'size-8', md: 'size-10', lg: 'size-12' } as const;
const variants = {
  ghost: 'text-fg-muted hover:bg-surface-hover hover:text-fg',
  overlay: 'text-white bg-black/30 backdrop-blur-md hover:bg-black/50',
  solid: 'bg-surface text-fg hover:bg-surface-hover',
} as const;

export function IconButton({
  label,
  shortcut,
  size = 'md',
  variant = 'ghost',
  active = false,
  tooltip = true,
  className,
  children,
  type = 'button',
  ...props
}: IconButtonProps) {
  const button = (
    <button
      type={type}
      aria-label={label}
      aria-pressed={props['aria-pressed']}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full transition-colors duration-150 disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-[1.15em]',
        sizes[size],
        variants[variant],
        active && 'text-accent',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
  if (!tooltip) return button;
  return (
    <Tooltip content={label} shortcut={shortcut}>
      {button}
    </Tooltip>
  );
}
