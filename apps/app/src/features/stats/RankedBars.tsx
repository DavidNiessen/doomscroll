import type { ReactNode } from 'react';

import { Tooltip } from '@/components/ui/Tooltip';

export interface RankedRow {
  key: string;
  name: ReactNode;
  value: number;
  /** The value as printed at the end of the bar. */
  figure: string;
  /** More numbers, shown on hover; the chart's table view has them too. */
  detail?: string;
}

/**
 * One bar per row on a shared baseline, largest first, each with its
 * figure. Narrow cards move the bar under the name.
 */
export function RankedBars({ rows, label }: { rows: readonly RankedRow[]; label: string }) {
  const max = Math.max(0, ...rows.map((row) => row.value));
  return (
    <ul aria-label={label} className="@container flex flex-col gap-3">
      {rows.map((row) => {
        const item = (
          <li
            key={row.key}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-sm outline-offset-2 @md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto]"
          >
            <div className="min-w-0 truncate text-sm">{row.name}</div>
            <div className="order-last col-span-2 @md:order-none @md:col-span-1" aria-hidden>
              <div
                className="bg-chart-series h-2.5 rounded-e-[4px]"
                style={{
                  width: `${max > 0 ? (row.value / max) * 100 : 0}%`,
                  minWidth: row.value > 0 ? 2 : 0,
                }}
              />
            </div>
            <div className="text-end text-sm font-medium tabular-nums">{row.figure}</div>
          </li>
        );
        return row.detail ? (
          <Tooltip key={row.key} content={row.detail}>
            {item}
          </Tooltip>
        ) : (
          item
        );
      })}
    </ul>
  );
}
