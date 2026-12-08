import { type KeyboardEvent, type PointerEvent, useId, useRef, useState } from 'react';

import { cn } from '@/components/ui/cn';

export interface Column {
  key: string;
  value: number;
  /** Names the column in the tooltip and to screen readers. */
  label: string;
  /** Shown under the column; leave out to keep the axis uncluttered. */
  axisLabel?: string;
}

/** A labelled horizontal line, e.g. a limit. */
export interface Reference {
  value: number;
  label: string;
}

/** Where along `0..max` a value sits, in percent. */
function percent(value: number, max: number): number {
  return max > 0 ? Math.min(100, (value / max) * 100) : 0;
}

/**
 * Columns from a shared baseline, one series. Pointing anywhere over the
 * plot picks the nearest column and shows its value. To assistive tech
 * and the keyboard it is a list of columns: arrow keys move between
 * them, and each one reads as its label and value.
 */
export function ColumnChart({
  label,
  columns,
  ticks,
  formatValue,
  formatTick,
  reference,
}: {
  /** What the chart shows, for screen readers. */
  label: string;
  columns: readonly Column[];
  /** Axis values from 0 up; the last is the top of the plot. */
  ticks: readonly number[];
  formatValue: (value: number) => string;
  formatTick: (value: number) => string;
  reference?: Reference | undefined;
}) {
  const [active, setActive] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const id = useId();
  const optionId = (index: number) => `${id}-${index}`;
  const max = ticks.at(-1) ?? 0;
  const count = columns.length;
  const current = active === null ? undefined : columns[active];

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = plot.current?.getBoundingClientRect();
    if (!bounds || bounds.width === 0 || count === 0) return;
    const index = Math.floor(((event.clientX - bounds.left) / bounds.width) * count);
    setActive(Math.min(count - 1, Math.max(0, index)));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = active ?? count - 1;
    const to =
      event.key === 'ArrowLeft'
        ? from - 1
        : event.key === 'ArrowRight'
          ? from + 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? count - 1
              : null;
    if (to === null) return;
    // The chart owns these keys while focused, not the app's shortcuts.
    event.preventDefault();
    event.stopPropagation();
    setActive(Math.min(count - 1, Math.max(0, to)));
  };

  return (
    <div className="flex gap-2 pt-2">
      {/* Tick labels; an invisible copy in the flow sizes the column. */}
      <div className="text-fg-muted relative text-xs tabular-nums" aria-hidden>
        {ticks.map((tick) => (
          <span key={tick} className="invisible block h-0 overflow-hidden">
            {formatTick(tick)}
          </span>
        ))}
        <div className="relative h-44">
          {ticks.map((tick) => (
            <span
              key={tick}
              className="absolute end-0 translate-y-1/2 leading-none whitespace-nowrap"
              style={{ bottom: `${percent(tick, max)}%` }}
            >
              {formatTick(tick)}
            </span>
          ))}
        </div>
      </div>

      <div className="min-w-0 flex-1">
        <div
          ref={plot}
          role="listbox"
          aria-label={label}
          aria-activedescendant={active === null ? undefined : optionId(active)}
          tabIndex={0}
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={() => {
            setActive(null);
          }}
          onFocus={() => {
            setActive((current) => current ?? count - 1);
          }}
          onBlur={() => {
            setActive(null);
          }}
          onKeyDown={onKeyDown}
          className="relative h-44 touch-pan-y rounded-sm outline-offset-4"
        >
          {ticks.slice(1).map((tick) => (
            <div
              key={tick}
              className="bg-chart-grid absolute inset-x-0 h-px"
              style={{ bottom: `${percent(tick, max)}%` }}
              aria-hidden
            />
          ))}

          <div className="absolute inset-0 flex items-end">
            {columns.map((column, index) => (
              <div
                key={column.key}
                id={optionId(index)}
                role="option"
                aria-selected={active === index}
                aria-label={`${column.label}: ${formatValue(column.value)}`}
                className="flex h-full flex-1 items-end justify-center"
              >
                <div
                  className={cn(
                    'bg-chart-series rounded-t-[4px] transition-opacity',
                    active !== null && active !== index && 'opacity-45',
                  )}
                  style={{
                    height: `${percent(column.value, max)}%`,
                    minHeight: column.value > 0 ? 2 : 0,
                    // Never wider than 24px; neighbours keep a 2px gap.
                    width: 'min(24px, calc(100% - 2px))',
                  }}
                />
              </div>
            ))}
          </div>

          <div className="bg-chart-axis absolute inset-x-0 bottom-0 h-px" aria-hidden />

          {reference && reference.value <= max && (
            <div
              className="bg-fg-muted pointer-events-none absolute inset-x-0 h-px"
              style={{ bottom: `${percent(reference.value, max)}%` }}
              aria-hidden
            />
          )}

          {current && active !== null && (
            <ColumnTooltip
              value={formatValue(current.value)}
              label={current.label}
              left={((active + 0.5) / count) * 100}
              bottom={percent(current.value, max)}
            />
          )}
        </div>

        <div className="text-fg-muted relative mt-1.5 h-4 text-xs" aria-hidden>
          {columns.map((column, index) => {
            if (!column.axisLabel) return null;
            const left = ((index + 0.5) / count) * 100;
            return (
              <span
                key={column.key}
                className="absolute top-0 whitespace-nowrap"
                // Shifted by its own position, so the first and last
                // labels stay inside the chart.
                style={{ left: `${left}%`, transform: `translateX(-${left}%)` }}
              >
                {column.axisLabel}
              </span>
            );
          })}
        </div>
        {reference && (
          // Named in a key rather than on the line, where it would cover
          // the newest columns.
          <p className="text-fg-muted mt-2 flex items-center gap-2 text-xs">
            <span className="bg-fg-muted h-px w-4" aria-hidden />
            {reference.label}
          </p>
        )}
      </div>
    </div>
  );
}

function ColumnTooltip({
  value,
  label,
  left,
  bottom,
}: {
  value: string;
  label: string;
  /** Centre of the column, in percent of the plot width. */
  left: number;
  /** Top of the column, in percent of the plot height. */
  bottom: number;
}) {
  return (
    <div
      className="bg-bg-elevated border-border pointer-events-none absolute z-10 rounded-md border px-2 py-1 whitespace-nowrap shadow-lg"
      style={{
        left: `${left}%`,
        bottom: `calc(${bottom}% + 8px)`,
        transform: `translateX(-${left}%)`,
      }}
      aria-hidden
    >
      <div className="text-sm font-semibold">{value}</div>
      <div className="text-fg-muted text-xs">{label}</div>
    </div>
  );
}
