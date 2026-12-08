import type { DateRange } from '@/domain/repositories';
import { formatDate } from '@/domain/services/dateFormat';
import { formatDuration, formatNumber } from '@/domain/services/format';
import type { WeekStart } from '@/domain/services/schedule';
import {
  chartSeries,
  rollingAverage,
  ROLLING_WINDOW,
  type Bucket,
  type BucketUnit,
} from '@/domain/services/series';
import type { ValuesByDate } from '@/domain/services/targets';
import type { Habit, ISODate } from '@/domain/types';

/** "Aug 2026": a month bar's label (ANL-7). */
export const monthShort = (d: ISODate) =>
  new Date(`${d.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString(undefined, {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** How a chart value reads, by habit type. */
export function valueFormat(habit: Pick<Habit, 'type' | 'unit'>, unit: BucketUnit) {
  switch (habit.type) {
    case 'boolean':
      return unit === 'day'
        ? (v: number) => (v ? 'Done' : 'Not done')
        : (v: number) => `${formatNumber(v)} done`;
    case 'duration':
      return (v: number) => formatDuration(v);
    case 'rating':
      return (v: number) => formatNumber(v, 1);
    case 'number':
      return (v: number) => (habit.unit ? `${formatNumber(v, 1)} ${habit.unit}` : formatNumber(v, 1));
  }
}

/**
 * Everything `BarChart` needs to chart a habit over a range (ANL-3, ANL-7, TRND-1): bars by
 * day, week or month, their labels and scale, and the rolling average line (none over
 * daily yes/no bars, which don't average into anything readable). Shared by the Analytics
 * cards and the habit's lifetime chart.
 */
export function habitChart(
  habit: Pick<Habit, 'type' | 'unit' | 'ratingScale'>,
  values: ValuesByDate,
  range: DateRange,
  { weekStart, today, dateFormat }: { weekStart: WeekStart; today: ISODate; dateFormat: string },
) {
  const series = chartSeries(habit, values, range, { weekStart, today });
  const showLine = !(habit.type === 'boolean' && series.unit === 'day');
  const line = showLine ? rollingAverage(series.buckets, ROLLING_WINDOW[series.unit]) : undefined;
  const short = (d: ISODate) => formatDate(d, dateFormat, false);
  const dateLabel = (b: Bucket) =>
    series.unit === 'month'
      ? monthShort(b.from)
      : b.from === b.to
        ? short(b.from)
        : `${short(b.from)} – ${short(b.to)}`;
  const max =
    habit.type === 'boolean'
      ? { day: 1, week: 7, month: 31 }[series.unit]
      : habit.type === 'rating'
        ? (habit.ratingScale?.max ?? 10)
        : undefined;
  return {
    buckets: series.buckets,
    unit: series.unit,
    format: valueFormat(habit, series.unit),
    dateLabel,
    max,
    line,
    lineLabel: line ? `${ROLLING_WINDOW[series.unit]}-${series.unit} average` : undefined,
  };
}
