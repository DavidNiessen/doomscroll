import { keepPreviousData, useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { ChartColumn, CircleAlert, Clock } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { Page } from '@/components/layout/Page';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import { EmptyState } from '@/components/ui/EmptyState';
import { ProviderBadge } from '@/components/ui/ProviderBadge';
import { Segmented } from '@/components/ui/Segmented';
import { Spinner } from '@/components/ui/Spinner';
import { useSession } from '@/features/wellbeing/session';
import { useTodayScreenTime } from '@/features/wellbeing/today';
import { api } from '@/lib/api';
import type { DayUsage } from '@/lib/bindings/DayUsage';
import type { UsageStats } from '@/lib/bindings/UsageStats';
import { localDateKey, parseLocalDate } from '@/lib/dates';
import { day, duration, screenTime, statNumber } from '@/lib/format';
import { i18n } from '@/lib/i18n';
import { toIpcError } from '@/lib/ipc';
import { keys, settingsQuery } from '@/lib/queries';

import { countSteps, DURATION_STEPS, durationTickFormat, labelledColumns, niceTicks } from './axis';
import { ChartCard } from './ChartCard';
import { type Column, ColumnChart } from './ColumnChart';
import { DEFAULT_STATS_RANGE, STATS_RANGES, type StatsRange } from './range';
import { RankedBars } from './RankedBars';

const route = getRouteApi('/shell/stats');

const MINUTE = 60_000;
/** Share of the daily limit from which the meter warns. */
const NEAR_LIMIT = 0.8;
/** Columns between date labels on the daily chart, per range. */
const DAY_LABEL_EVERY: Record<StatsRange, number> = { 7: 1, 30: 7, 90: 14 };

/** How you spend time here: today against your limit, then a chosen range. */
export function StatsPage() {
  const { t } = useTranslation();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const range = search.range ?? DEFAULT_STATS_RANGE;
  const labels: Record<StatsRange, string> = {
    7: t('stats.week'),
    30: t('stats.month'),
    90: t('stats.quarter'),
  };

  return (
    <Page title={t('stats.title')}>
      <p className="text-fg-muted mb-4 text-sm">{t('stats.subtitle')}</p>
      <TodayCard />
      <div className="mt-8 mb-4">
        <Segmented
          label={t('stats.range')}
          value={String(range)}
          options={STATS_RANGES.map((value) => ({ value: String(value), label: labels[value] }))}
          onChange={(value) => {
            const next = Number(value);
            void navigate({
              search: next === DEFAULT_STATS_RANGE ? {} : { range: next as StatsRange },
              replace: true,
            });
          }}
        />
      </div>
      <RangeStats range={range} />
    </Page>
  );
}

/** Today's screen time, live, measured against the daily limit. */
function TodayCard() {
  const { t } = useTranslation();
  const today = useTodayScreenTime();
  const session = useSession((state) => state.activeMs);
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const limitMinutes = settings.wellbeing.dailyLimitMinutes;

  return (
    <section
      aria-labelledby="today-title"
      className="border-border bg-surface/40 rounded-lg border p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h2 id="today-title" className="text-fg-muted text-sm font-medium">
            {t('stats.screenTimeToday')}
          </h2>
          <p className="text-5xl font-semibold tracking-tight">
            {today === undefined ? '–' : screenTime(today)}
          </p>
        </div>
        <p className="text-fg-muted text-sm">
          {t('stats.session')} <span className="text-fg font-medium">{screenTime(session)}</span>
        </p>
      </div>
      {limitMinutes ? (
        <LimitMeter used={today ?? 0} limit={limitMinutes * MINUTE} />
      ) : (
        <Link
          to="/settings"
          search={{ section: 'wellbeing' }}
          className="text-fg-muted hover:text-fg mt-3 inline-block text-sm underline underline-offset-2"
        >
          {t('stats.setLimit')}
        </Link>
      )}
    </section>
  );
}

function LimitMeter({ used, limit }: { used: number; limit: number }) {
  const { t } = useTranslation();
  const ratio = used / limit;
  const state = ratio >= 1 ? 'over' : ratio >= NEAR_LIMIT ? 'near' : 'fine';
  const fill = { fine: 'bg-chart-series', near: 'bg-warning', over: 'bg-danger' }[state];
  const track = { fine: 'bg-chart-series/20', near: 'bg-warning/20', over: 'bg-danger/20' }[state];
  const text = t('stats.limitOf', { used: screenTime(used), limit: duration(limit) });
  return (
    <div className="mt-4">
      <div
        role="meter"
        aria-label={t('settings.dailyLimit')}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(used, limit)}
        aria-valuetext={text}
        className={cn('h-2 overflow-hidden rounded-full', track)}
      >
        <div
          className={cn('h-full rounded-full transition-[width]', fill)}
          style={{ width: `${Math.min(100, ratio * 100)}%` }}
        />
      </div>
      <p className="text-fg-muted mt-2 flex items-center gap-1.5 text-sm">
        {state === 'over' && <CircleAlert className="text-danger size-4" aria-hidden />}
        {state === 'near' && <Clock className="text-warning size-4" aria-hidden />}
        <span>
          {state === 'over' && (
            <span className="text-fg font-medium">{t('stats.overLimit')} · </span>
          )}
          {state === 'near' && (
            <span className="text-fg font-medium">{t('stats.nearLimit')} · </span>
          )}
          {text}
        </span>
      </p>
    </div>
  );
}

/** Replaces today's recorded screen time with the live figure. */
function withLiveToday(days: readonly DayUsage[], today: number | undefined): DayUsage[] {
  const key = localDateKey(new Date());
  return days.map((entry) =>
    entry.date === key && today !== undefined
      ? { ...entry, screenTimeMs: Math.max(entry.screenTimeMs, today) }
      : entry,
  );
}

function RangeStats({ range }: { range: StatsRange }) {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: keys.stats(range),
    queryFn: () => api.usage.stats(range),
    // A new range keeps showing the previous one until it arrives.
    placeholderData: keepPreviousData,
  });

  if (query.isPending) {
    return (
      <div className="grid place-items-center py-16">
        <Spinner label={t('app.loading')} />
      </div>
    );
  }
  if (query.isError) {
    return (
      <EmptyState
        title={t('errors.loadFailed')}
        body={toIpcError(query.error).message}
        action={
          <Button
            onClick={() => {
              void query.refetch();
            }}
          >
            {t('common.retry')}
          </Button>
        }
      />
    );
  }
  return (
    <div
      className={cn('transition-opacity', query.isPlaceholderData && 'opacity-60')}
      aria-busy={query.isPlaceholderData}
    >
      <RangeContent stats={query.data} range={range} />
    </div>
  );
}

function RangeContent({ stats, range }: { stats: UsageStats; range: StatsRange }) {
  const { t } = useTranslation();
  const today = useTodayScreenTime();
  const days = useMemo(() => withLiveToday(stats.days, today), [stats.days, today]);
  const totalScreenTime = days.reduce((sum, entry) => sum + entry.screenTimeMs, 0);

  if (totalScreenTime === 0 && stats.totalItems === 0) {
    return <EmptyState icon={<ChartColumn />} title={t('stats.noData')} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <StatTile label={t('stats.dailyAverage')}>{screenTime(totalScreenTime / range)}</StatTile>
        <StatTile label={t('stats.videosWatched')}>{statNumber(stats.totalItems)}</StatTile>
        <StatTile label={t('stats.perVideo')}>
          {stats.totalItems > 0 ? duration(stats.totalWatchMs / stats.totalItems) : '–'}
        </StatTile>
      </dl>
      <DailyChart days={days} range={range} />
      <div className="grid gap-4 lg:grid-cols-2">
        <ProviderChart stats={stats} />
        <HourChart byHour={stats.byHour} />
      </div>
      <CreatorList stats={stats} />
    </div>
  );
}

function StatTile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="border-border bg-surface/40 rounded-lg border p-4 last:max-sm:col-span-2">
      <dt className="text-fg-muted text-sm">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold">{children}</dd>
    </div>
  );
}

function DailyChart({ days, range }: { days: readonly DayUsage[]; range: StatsRange }) {
  const { t } = useTranslation();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const limitMinutes = settings.wellbeing.dailyLimitMinutes;
  const limit = limitMinutes ? limitMinutes * MINUTE : undefined;
  const labelled = labelledColumns(days.length, DAY_LABEL_EVERY[range]);
  const axisFormat = new Intl.DateTimeFormat(
    i18n.language,
    range === 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short' },
  );
  const columns: Column[] = days.map((entry, index) => {
    const date = parseLocalDate(entry.date).getTime();
    return {
      key: entry.date,
      value: entry.screenTimeMs,
      label: day(date),
      ...(labelled.has(index) ? { axisLabel: axisFormat.format(date) } : {}),
    };
  });
  const ticks = niceTicks(
    Math.max(limit ?? 0, ...days.map((entry) => entry.screenTimeMs)),
    DURATION_STEPS,
  );

  return (
    <ChartCard
      title={t('stats.daily')}
      description={t('stats.dailyHint')}
      table={{
        columns: [t('stats.columns.day'), t('stats.columns.screenTime'), t('stats.columns.videos')],
        rows: [...columns].reverse().map((column, index) => {
          const entry = days[days.length - 1 - index];
          return [column.label, duration(column.value), statNumber(entry?.items ?? 0)];
        }),
      }}
    >
      <ColumnChart
        label={t('stats.daily')}
        columns={columns}
        ticks={ticks}
        formatValue={duration}
        formatTick={durationTickFormat(ticks, i18n.language)}
        reference={
          limit === undefined
            ? undefined
            : { value: limit, label: t('stats.limitLine', { limit: duration(limit) }) }
        }
      />
    </ChartCard>
  );
}

function HourChart({ byHour }: { byHour: readonly number[] }) {
  const { t } = useTranslation();
  const hourFormat = new Intl.DateTimeFormat(i18n.language, { hour: 'numeric' });
  const timeFormat = new Intl.DateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' });
  const at = (hour: number) => new Date(2000, 0, 1, hour);
  const columns: Column[] = byHour.map((value, hour) => ({
    key: String(hour),
    value,
    label: `${timeFormat.format(at(hour))}–${timeFormat.format(at(hour + 1))}`,
    ...(hour % 6 === 0 ? { axisLabel: hourFormat.format(at(hour)) } : {}),
  }));
  const max = Math.max(0, ...byHour);
  const ticks = niceTicks(max, countSteps(max));
  const videos = (count: number) => t('stats.videoCount', { count });

  return (
    <ChartCard
      title={t('stats.byHour')}
      description={t('stats.byHourHint')}
      table={{
        columns: [t('stats.columns.hour'), t('stats.columns.videos')],
        rows: columns.map((column) => [column.label, statNumber(column.value)]),
      }}
    >
      <ColumnChart
        label={t('stats.byHour')}
        columns={columns}
        ticks={ticks}
        formatValue={videos}
        formatTick={statNumber}
      />
    </ChartCard>
  );
}

function percentOf(part: number, whole: number): string {
  return new Intl.NumberFormat(i18n.language, { style: 'percent' }).format(
    whole > 0 ? part / whole : 0,
  );
}

function ProviderChart({ stats }: { stats: UsageStats }) {
  const { t } = useTranslation();
  const providers = [...stats.providers]
    .filter((entry) => entry.watchMs > 0 || entry.items > 0)
    .sort((a, b) => b.watchMs - a.watchMs);
  const total = providers.reduce((sum, entry) => sum + entry.watchMs, 0);

  return (
    <ChartCard
      title={t('stats.byProvider')}
      description={t('stats.byProviderHint')}
      table={{
        columns: [
          t('stats.columns.provider'),
          t('stats.columns.time'),
          t('stats.columns.videos'),
          t('stats.columns.share'),
        ],
        rows: providers.map((entry) => [
          t(`providers.${entry.provider}`),
          duration(entry.watchMs),
          statNumber(entry.items),
          percentOf(entry.watchMs, total),
        ]),
      }}
    >
      <RankedBars
        label={t('stats.byProvider')}
        rows={providers.map((entry) => ({
          key: entry.provider,
          name: <ProviderBadge provider={entry.provider} className="text-sm font-normal" />,
          value: entry.watchMs,
          figure: duration(entry.watchMs),
          detail: t('stats.providerDetail', {
            videos: t('stats.videoCount', { count: entry.items }),
            share: percentOf(entry.watchMs, total),
          }),
        }))}
      />
    </ChartCard>
  );
}

function CreatorList({ stats }: { stats: UsageStats }) {
  const { t } = useTranslation();
  if (stats.topCreators.length === 0) return null;
  return (
    <ChartCard
      title={t('stats.topCreators')}
      table={{
        columns: [
          t('stats.columns.creator'),
          t('stats.columns.provider'),
          t('stats.columns.videos'),
        ],
        rows: stats.topCreators.map((creator) => [
          `${creator.displayName || creator.handle} (@${creator.handle})`,
          t(`providers.${creator.provider}`),
          statNumber(creator.items),
        ]),
      }}
    >
      <RankedBars
        label={t('stats.topCreators')}
        rows={stats.topCreators.map((creator) => ({
          key: `${creator.provider}:${creator.handle}`,
          name: (
            <span className="flex min-w-0 items-center gap-1.5">
              <ProviderBadge provider={creator.provider} compact />
              <span className="max-w-full shrink-0 truncate">
                {creator.displayName || creator.handle}
              </span>
              {/* The handle gives way first when space runs out. */}
              <span className="text-fg-subtle min-w-0 truncate text-xs">@{creator.handle}</span>
            </span>
          ),
          value: creator.items,
          figure: statNumber(creator.items),
        }))}
      />
    </ChartCard>
  );
}
