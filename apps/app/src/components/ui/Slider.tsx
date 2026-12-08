import { Slider as Primitive } from 'radix-ui';

export function Slider({
  value,
  onValueChange,
  onValueCommit,
  min = 0,
  max = 1,
  step = 0.01,
  label,
}: {
  value: number;
  onValueChange?: (value: number) => void;
  onValueCommit?: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  label: string;
}) {
  return (
    <Primitive.Root
      value={[value]}
      min={min}
      max={max}
      step={step}
      onValueChange={([next]) => {
        if (next !== undefined) onValueChange?.(next);
      }}
      onValueCommit={([next]) => {
        if (next !== undefined) onValueCommit?.(next);
      }}
      className="relative flex h-5 w-full touch-none items-center select-none"
    >
      <Primitive.Track className="bg-surface-active relative h-1 grow rounded-full">
        <Primitive.Range className="bg-accent absolute h-full rounded-full" />
      </Primitive.Track>
      <Primitive.Thumb
        aria-label={label}
        className="block size-4 rounded-full bg-white shadow ring-0 transition-transform hover:scale-110"
      />
    </Primitive.Root>
  );
}
