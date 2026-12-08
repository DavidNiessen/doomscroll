/**
 * Column sizing for a board. Short videos are 9:16, so a column wider than
 * the video only adds letterboxing; narrower than the minimum and captions
 * become unreadable. Columns that do not fit become pages that snap.
 */

export interface LayoutInput {
  /** Space available for columns, in CSS pixels. */
  width: number;
  height: number;
  /** Relative width of each column (feed option, default 1). */
  weights: readonly number[];
  minWidth: number;
  maxWidth: number;
  gap: number;
  /** Phones show exactly one full-width column per page. */
  compact: boolean;
}

export interface Layout {
  widths: number[];
  /** Columns overflow horizontally and snap page by page. */
  paged: boolean;
  /** How many columns fit on screen at once. */
  perPage: number;
  gap: number;
}

const ASPECT = 9 / 16;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function layoutColumns({
  width,
  height,
  weights,
  minWidth,
  maxWidth,
  gap,
  compact,
}: LayoutInput): Layout {
  const count = weights.length;
  if (count === 0 || width <= 0) return { widths: [], paged: false, perPage: 0, gap };

  if (compact) {
    return { widths: weights.map(() => width), paged: count > 1, perPage: 1, gap: 0 };
  }

  const gaps = gap * (count - 1);
  const ideal = clamp(height * ASPECT, minWidth, maxWidth);
  const natural = weights.map((weight) => clamp(ideal * weight, minWidth, maxWidth * weight));
  if (natural.reduce((sum, value) => sum + value, 0) + gaps <= width) {
    return { widths: natural, paged: false, perPage: count, gap };
  }

  if (count * minWidth + gaps <= width) {
    const available = width - gaps;
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const shared = weights.map((weight) => (available * weight) / total);
    // Uneven weights must not squeeze a column below the minimum.
    const widths = shared.every((value) => value >= minWidth)
      ? shared
      : weights.map(() => available / count);
    return { widths, paged: false, perPage: count, gap };
  }

  const perPage = Math.max(1, Math.floor((width + gap) / (minWidth + gap)));
  const columnWidth = (width - gap * (perPage - 1)) / perPage;
  return { widths: weights.map(() => columnWidth), paged: true, perPage, gap };
}
