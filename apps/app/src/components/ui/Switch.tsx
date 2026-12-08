import { Switch as Primitive } from 'radix-ui';

export function Switch({
  checked,
  onCheckedChange,
  label,
  id,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label?: string;
  id?: string;
}) {
  return (
    <Primitive.Root
      id={id}
      checked={checked}
      onCheckedChange={onCheckedChange}
      aria-label={label}
      className="bg-surface-active data-[state=checked]:bg-accent relative h-6 w-10 shrink-0 rounded-full transition-colors"
    >
      <Primitive.Thumb className="block size-5 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[18px]" />
    </Primitive.Root>
  );
}
