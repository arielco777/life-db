import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { GoalSummary } from './GoalSummary';
import { HabitStatsCard } from './HabitStatsCard';
import { comparisonPeriod, periodFromParams, periodLabel, periodParams, type Period } from './period';
import { PeriodPicker } from './PeriodPicker';
import { WhatChanged } from './WhatChanged';
import { valuesByHabit, type ValuesByDate } from '@/domain/services/targets';
import { trendOf, trendStart, whatChanged } from '@/domain/services/trends';
import { DutyStats } from '@/features/duties/DutyStats';
import { useEntries } from '@/features/habits/entryHooks';
import { useActiveHabits, useHabits } from '@/features/habits/hooks';
import { useSettings, useToday } from '@/features/settings/hooks';

const EMPTY: ValuesByDate = new Map();
const earlier = (a: string, b: string) => (a < b ? a : b);
const later = (a: string, b: string) => (a > b ? a : b);

/**
 * /analytics (tasks 13.1–13.5, 28.1–28.4): What changed lately, a period picker (week,
 * month, year, custom or all time), then a card per habit with its stats next to the
 * previous period's, its trend and a chart, then duties and goals. The period lives in the
 * URL, so going back restores it.
 */
export function AnalyticsPage() {
  const today = useToday();
  const { week_start, date_format } = useSettings();
  const [params, setParams] = useSearchParams();
  // All time starts at the first start date of any habit, archived ones included (ANL-6).
  const all = useHabits();
  const earliest = all.data?.reduce<string | undefined>(
    (min, h) => (!min || h.startDate < min ? h.startDate : min),
    undefined,
  );
  const period = periodFromParams(params, today, week_start, earliest);
  const previous = comparisonPeriod(period);
  const setPeriod = (p: Period) => setParams(periodParams(p), { replace: true });

  // Habits active at any point in the period (archived ones too, when they were active then),
  // and one query for the entries of both periods and the last 120 days the trends read.
  const habits = useActiveHabits(period.range);
  const entries = useEntries({
    from: earlier(previous?.range.from ?? period.range.from, trendStart(today)),
    to: later(period.range.to, today),
  });
  const byHabit = useMemo(() => valuesByHabit(entries.data ?? []), [entries.data]);
  const opts = { weekStart: week_start };
  const changed = useMemo(
    () => whatChanged(all.data ?? [], byHabit, today, { weekStart: week_start }),
    [all.data, byHabit, today, week_start],
  );
  const habitsById = useMemo(() => new Map((all.data ?? []).map((h) => [h.id, h])), [all.data]);
  const name = periodLabel(period, date_format);
  const previousName = previous ? periodLabel(previous, date_format) : '';
  const list = habits.data ?? [];

  return (
    <section className="stack analytics">
      <h1 className="page-title">Analytics</h1>
      {all.data && !entries.isPending && <WhatChanged trends={changed} habits={habitsById} />}
      <PeriodPicker period={period} onChange={setPeriod} today={today} earliest={earliest} />

      <section className="stack-sm" aria-labelledby="analytics-habits">
        <h2 id="analytics-habits">Habits</h2>
        {habits.isPending || entries.isPending ? (
          <p className="muted">Loading…</p>
        ) : habits.error || entries.error ? (
          <p className="error">Couldn't load the stats.</p>
        ) : list.length === 0 ? (
          <p className="small muted">No habits were active in this period.</p>
        ) : (
          <div className="stats-grid">
            {list.map((h) => (
              <HabitStatsCard
                key={h.id}
                habit={h}
                period={period}
                periodName={name}
                previous={previous}
                previousName={previousName}
                trend={trendOf(h, byHabit.get(h.id) ?? EMPTY, today, opts)}
                values={byHabit.get(h.id) ?? EMPTY}
                today={today}
              />
            ))}
          </div>
        )}
      </section>

      <DutyStats
        period={period}
        periodName={name}
        previous={previous}
        previousName={previousName}
        today={today}
      />

      <GoalSummary />
    </section>
  );
}
