import { Check } from 'lucide-react';
import { DropdownMenu as Primitive } from 'radix-ui';
import type { ReactNode } from 'react';

import { cn } from './cn';

export const Menu = Primitive.Root;
export const MenuTrigger = Primitive.Trigger;

export function MenuContent({
  children,
  align = 'end',
}: {
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
}) {
  return (
    <Primitive.Portal>
      <Primitive.Content
        align={align}
        sideOffset={6}
        collisionPadding={8}
        className="bg-bg-elevated border-border z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-48 overflow-y-auto rounded-lg border p-1 shadow-xl"
      >
        {children}
      </Primitive.Content>
    </Primitive.Portal>
  );
}

export function MenuItem({
  icon,
  children,
  onSelect,
  danger = false,
  disabled = false,
  className,
}: {
  icon?: ReactNode;
  children: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Primitive.Item
      disabled={disabled}
      onSelect={onSelect}
      className={cn(
        'flex cursor-default items-center gap-2.5 rounded-md px-2.5 py-2 text-sm outline-none select-none data-[disabled]:opacity-40 [&_svg]:size-4',
        danger
          ? 'text-danger data-[highlighted]:bg-danger-muted'
          : 'text-fg data-[highlighted]:bg-surface-hover',
        className,
      )}
    >
      {icon}
      {children}
    </Primitive.Item>
  );
}

export function MenuSeparator() {
  return <Primitive.Separator className="bg-border mx-1 my-1 h-px" />;
}

/** A toggle that keeps the menu open, so several can be changed in a row. */
export function MenuCheckboxItem({
  checked,
  onCheckedChange,
  children,
  disabled = false,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <Primitive.CheckboxItem
      checked={checked}
      disabled={disabled}
      onCheckedChange={onCheckedChange}
      onSelect={(event) => {
        event.preventDefault();
      }}
      className="text-fg data-[highlighted]:bg-surface-hover flex cursor-default items-center gap-2.5 rounded-md px-2.5 py-2 text-sm outline-none select-none data-[disabled]:opacity-40"
    >
      <span className="grid size-4 place-items-center">
        <Primitive.ItemIndicator>
          <Check className="text-accent size-4" />
        </Primitive.ItemIndicator>
      </span>
      <span className="min-w-0 truncate">{children}</span>
    </Primitive.CheckboxItem>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <Primitive.Label className="text-fg-subtle px-2.5 pt-2 pb-1 text-xs font-medium">
      {children}
    </Primitive.Label>
  );
}

/** A set of choices of which exactly one is picked, such as a speed. */
export function MenuRadioGroup({
  value,
  onValueChange,
  children,
}: {
  value: string;
  onValueChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <Primitive.RadioGroup value={value} onValueChange={onValueChange}>
      {children}
    </Primitive.RadioGroup>
  );
}

export function MenuRadioItem({ value, children }: { value: string; children: ReactNode }) {
  return (
    <Primitive.RadioItem
      value={value}
      className="text-fg data-[highlighted]:bg-surface-hover flex cursor-default items-center gap-2.5 rounded-md px-2.5 py-2 text-sm outline-none select-none"
    >
      <span className="grid size-4 place-items-center">
        <Primitive.ItemIndicator>
          <Check className="text-accent size-4" />
        </Primitive.ItemIndicator>
      </span>
      <span className="min-w-0 truncate">{children}</span>
    </Primitive.RadioItem>
  );
}
