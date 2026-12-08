import { ChartColumn, Table2 } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { IconButton } from '@/components/ui/IconButton';

/** The same numbers a chart shows, as rows and columns. */
export interface ChartTable {
  columns: readonly string[];
  rows: readonly (readonly string[])[];
}

/**
 * A titled chart that can switch to a table of the same data, so no value
 * depends on seeing colour or hovering a mark.
 */
export function ChartCard({
  title,
  description,
  table,
  children,
}: {
  title: string;
  description?: string;
  table: ChartTable;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [asTable, setAsTable] = useState(false);
  const titleId = useId();
  return (
    <figure
      aria-labelledby={titleId}
      className="border-border bg-surface/40 m-0 flex min-w-0 flex-col rounded-lg border p-4"
    >
      <header className="mb-4 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="font-display text-base font-semibold">
            {title}
          </h2>
          {description && <p className="text-fg-muted text-sm">{description}</p>}
        </div>
        <IconButton
          label={asTable ? t('stats.showChart') : t('stats.showTable')}
          size="sm"
          aria-pressed={asTable}
          onClick={() => {
            setAsTable((current) => !current);
          }}
        >
          {asTable ? <ChartColumn /> : <Table2 />}
        </IconButton>
      </header>
      {asTable ? <DataTable table={table} /> : children}
    </figure>
  );
}

function DataTable({ table }: { table: ChartTable }) {
  return (
    <div className="max-h-80 overflow-y-auto">
      <table className="w-full text-sm">
        <thead className="bg-bg-elevated sticky top-0">
          <tr>
            {table.columns.map((column, index) => (
              <th
                key={column}
                scope="col"
                className={
                  index === 0
                    ? 'text-fg-muted py-1.5 text-start font-medium'
                    : 'text-fg-muted py-1.5 text-end font-medium'
                }
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-border divide-y">
          {table.rows.map((row) => (
            <tr key={row.join('\u0000')}>
              {row.map((cell, index) =>
                index === 0 ? (
                  <th key={index} scope="row" className="py-1.5 text-start font-normal">
                    {cell}
                  </th>
                ) : (
                  <td key={index} className="py-1.5 text-end tabular-nums">
                    {cell}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
