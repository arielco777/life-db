import { Fragment, useEffect, useMemo, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { BarChart } from './BarChart';
import { habitChart, monthShort } from './habitChart';
import { measureText } from './trendText';
import { TrendChip } from './TrendChip';
import { formatDate } from '@/domain/services/dateFormat';
import { formatDuration, formatNumber, formatPercent } from '@/domain/services/format';
import {
  bestWorstMonths,
  betterIsHigher,
  lifetime,
  monthMeasures,
  records,
  yearSummaries,
  type Records,
  type YearSummary,
} from '@/domain/services/history';
import type { HabitStats } from '@/domain/services/stats';
import { valuesByDate } from '@/domain/services/targets';
import { trendOf, trendStart } from '@/domain/services/trends';
import type { Habit, ISODate } from '@/domain/types';
import { useEntries } from '@/features/habits/entryHooks';
import { useSettings, useToday } from '@/features/settings/hooks';

/** The year table's columns, by habit type (HIST-2). */
const YEAR_COLUMNS: Record<Habit['type'], string[]> = {
  boolean: ['Done / expected', 'Completion', 'Longest streak'],
  number: ['Average', 'Total', 'Days logged'],
  duration: ['Total', 'Average per active day', 'Days logged'],
  rating: ['Average', 'Lowest', 'Highest', 'Days logged'],
};

const dash = '–';

function yearCells(habit: Pick<Habit, 'unit' | 'ratingScale'>, s: HabitStats): string[] {
  const num = (v: number | null, digits = 1) =>
    v === null ? dash : habit.unit ? `${formatNumber(v, digits)} ${habit.unit}` : formatNumber(v, digits);
  switch (s.type) {
    case 'boolean':
      return [
        `${s.done} / ${s.expected}`,
        s.completion === null ? dash : formatPercent(s.completion),
        `${s.longestStreak} ${s.streakUnit}${s.longestStreak === 1 ? '' : 's'}`,
      ];
    case 'number':
      return [num(s.average), num(s.total), String(s.daysLogged)];
    case 'duration':
      return [
        formatDuration(s.total),
        s.averagePerCalendarDay === null ? dash : formatDuration(s.averagePerCalendarDay),
        String(s.daysLogged),
      ];
    case 'rating': {
      const r = (v: number | null) => (v === null ? dash : formatNumber(v, 1));
      return [r(s.average), r(s.min), r(s.max), String(s.daysLogged)];
    }
  }
}

/**
 * The habit page's Trend and History sections (task 29.1, TRND-3, HIST-1..5): its trend,
 * then its whole life: a chart by month (or week, for younger habits) with the rolling
 * average, a row per year, its best and worst months and its records. Works the same for
 * archived and ended habits. `#history` in the URL scrolls here (the Analytics link).
 */
export function HabitHistory({ habit }: { habit: Habit }) {
  const today = useToday();
  const { week_start, date_format } = useSettings();
  const life = lifetime(habit, today);
  const from = life && life.from < trendStart(today) ? life.from : trendStart(today);
  // One query: the lifetime, plus the last 120 days for the trend.
  const entries = useEntries({ from, to: today }, [habit.id]);
  const values = useMemo(() => valuesByDate(entries.data ?? []), [entries.data]);
  const opts = { weekStart: week_start, today };
  const fmt = (d: ISODate) => formatDate(d, date_format);
  const fmtShort = (d: ISODate) => formatDate(d, date_format, false);

  const sectionRef = useRef<HTMLElement>(null);
  const { hash } = useLocation();
  useEffect(() => {
    if (hash === '#history' && !entries.isPending) sectionRef.current?.scrollIntoView?.({ block: 'start' });
  }, [hash, entries.isPending]);

  if (entries.isPending) return <p className="muted">Loading history…</p>;
  const trend = trendOf(habit, values, today, { weekStart: week_start });
  const years = yearSummaries(habit, values, opts);
  const months = bestWorstMonths(habit, monthMeasures(habit, values, opts));
  const recs = records(habit, values, opts);

  return (
    <>
      <section className="stack-sm" aria-labelledby="habit-trend">
        <h2 id="habit-trend">Trend</h2>
        <TrendChip habit={habit} trend={trend} />
      </section>

      <section
        id="history"
        ref={sectionRef}
        className="stack-sm habit-history"
        aria-labelledby="habit-history"
      >
        <h2 id="habit-history">
          History
          {life && <span className="small muted"> since {fmt(life.from)}</span>}
        </h2>
        {!life ? (
          <p className="small muted">This habit hasn’t started yet.</p>
        ) : (
          <>
            <BarChart
              {...habitChart(habit, values, life, { ...opts, dateFormat: date_format })}
              title={`${habit.name}, whole history`}
            />

            <div className="table-scroll">
              <table className="stats-table history-years">
                <caption className="sr-only">{habit.name}, year by year</caption>
                <thead>
                  <tr>
                    <th scope="col">Year</th>
                    {YEAR_COLUMNS[habit.type].map((c) => (
                      <th key={c} scope="col">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {years.map((y) => (
                    <tr key={y.year}>
                      <th scope="row">
                        {y.year}
                        <YearNote y={y} today={today} fmtShort={fmtShort} />
                      </th>
                      {yearCells(habit, y.stats).map((c, i) => (
                        <td key={i}>{c}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <dl className="facts history-facts">
              {months ? (
                <>
                  <dt>{months.labels === 'best-worst' ? 'Best month' : 'Highest month'}</dt>
                  <dd>
                    {monthShort(`${months.best.month}-01`)} · {measureText(habit, months.best.measure.value!)}
                  </dd>
                  <dt>{months.labels === 'best-worst' ? 'Worst month' : 'Lowest month'}</dt>
                  <dd>
                    {monthShort(`${months.worst.month}-01`)} ·{' '}
                    {measureText(habit, months.worst.measure.value!)}
                  </dd>
                </>
              ) : (
                <>
                  <dt>Months</dt>
                  <dd className="muted">Not enough history yet to compare months.</dd>
                </>
              )}
              <RecordFacts habit={habit} recs={recs} fmt={fmt} />
            </dl>
          </>
        )}
      </section>
    </>
  );
}

/** "(from Mar 14)", "(so far)", "(to Jun 30)" after a partial year (HIST-2). */
function YearNote({ y, today, fmtShort }: { y: YearSummary; today: ISODate; fmtShort(d: ISODate): string }) {
  const parts = [
    y.partialFrom && `from ${fmtShort(y.partialFrom)}`,
    y.partialTo && (y.partialTo === today ? 'so far' : `to ${fmtShort(y.partialTo)}`),
  ].filter(Boolean);
  return parts.length ? <span className="small muted"> ({parts.join(', ')})</span> : null;
}

/** HIST-4: the longest streak, or the best/worst (highest/lowest) day, with dates. */
function RecordFacts({ habit, recs, fmt }: { habit: Habit; recs: Records; fmt(d: ISODate): string }) {
  if (recs.kind === 'streak') {
    const s = recs.longest;
    return (
      <>
        <dt>Longest streak ever</dt>
        <dd>
          {s ? (
            <>
              {s.length} {s.unit}
              {s.length === 1 ? '' : 's'} · {fmt(s.from)} – {fmt(s.to)}
            </>
          ) : (
            <span className="muted">No streak yet</span>
          )}
        </dd>
      </>
    );
  }
  const value = (v: number) =>
    habit.type === 'duration'
      ? formatDuration(v)
      : habit.type === 'rating'
        ? `${formatNumber(v, 1)} / ${habit.ratingScale?.max ?? 10}`
        : habit.unit
          ? `${formatNumber(v, 1)} ${habit.unit}`
          : formatNumber(v, 1);
  const higher = betterIsHigher(habit);
  const rows: [string, { value: number; date: ISODate } | null][] =
    higher === null
      ? [
          ['Highest day', recs.highest],
          ['Lowest day', recs.lowest],
        ]
      : [
          ['Best day', higher ? recs.highest : recs.lowest],
          ['Worst day', higher ? recs.lowest : recs.highest],
        ];
  return (
    <>
      {rows.map(([label, r]) => (
        <Fragment key={label}>
          <dt>{label}</dt>
          <dd>
            {r ? `${value(r.value)} · ${fmt(r.date)}` : <span className="muted">Nothing logged yet</span>}
          </dd>
        </Fragment>
      ))}
    </>
  );
}
