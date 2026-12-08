/** The time ranges the statistics can show, in days. */
export const STATS_RANGES = [7, 30, 90] as const;
export type StatsRange = (typeof STATS_RANGES)[number];
export const DEFAULT_STATS_RANGE: StatsRange = 7;

/** The range a search parameter names, if it is one of ours. */
export function parseStatsRange(value: unknown): StatsRange | undefined {
  return STATS_RANGES.find((range) => range === Number(value));
}
