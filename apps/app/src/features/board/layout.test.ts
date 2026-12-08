import { describe, expect, it } from 'vitest';

import { layoutColumns } from './layout';

const base = { minWidth: 300, maxWidth: 520, gap: 8, compact: false };

describe('layoutColumns', () => {
  it('sizes columns to the video when there is room', () => {
    const layout = layoutColumns({ ...base, width: 2000, height: 800, weights: [1, 1] });
    expect(layout.paged).toBe(false);
    expect(layout.widths).toEqual([450, 450]);
  });

  it('respects the maximum width', () => {
    const layout = layoutColumns({ ...base, width: 3000, height: 1400, weights: [1] });
    expect(layout.widths).toEqual([520]);
  });

  it('shares the width when ideal columns do not fit', () => {
    const layout = layoutColumns({ ...base, width: 1232, height: 900, weights: [1, 1, 1, 1] });
    expect(layout.paged).toBe(false);
    expect(layout.widths).toEqual([302, 302, 302, 302]);
  });

  it('falls back to equal widths when weights would squeeze a column', () => {
    const layout = layoutColumns({ ...base, width: 1000, height: 900, weights: [2, 1, 1] });
    expect(layout.widths.every((value) => value >= 300)).toBe(true);
  });

  it('pages when columns cannot fit at their minimum', () => {
    const layout = layoutColumns({ ...base, width: 1000, height: 900, weights: [1, 1, 1, 1, 1] });
    expect(layout.paged).toBe(true);
    expect(layout.perPage).toBe(3);
    expect(layout.widths[0]).toBeCloseTo((1000 - 16) / 3);
  });

  it('shows one full-width column per page on phones', () => {
    const layout = layoutColumns({
      ...base,
      compact: true,
      width: 390,
      height: 700,
      weights: [1, 1],
    });
    expect(layout).toEqual({ widths: [390, 390], paged: true, perPage: 1, gap: 0 });
  });

  it('handles empty boards', () => {
    expect(layoutColumns({ ...base, width: 800, height: 600, weights: [] }).widths).toEqual([]);
  });
});
