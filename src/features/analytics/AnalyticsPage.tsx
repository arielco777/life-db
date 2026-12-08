import { useId, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ConnectionsTab, last90Days } from './ConnectionsTab';
import { GoalSummary } from './GoalSummary';
import { HabitStatsCard } from './HabitStatsCard';
import { comparisonPeriod, periodFromParams, periodLabel, periodParams, type Period } from './period';
import { PeriodPicker } from './PeriodPicker';
import { WhatChanged } from './WhatChanged';
import type { Habit, ISODate } from '@/domain/types';
import { valuesByHabit, type ValuesByDate } from '@/domain/services/targets';
import { trendOf, trendStart, whatChanged } from '@/domain/services/trends';
import { useCategories } from '@/features/categories/hooks';
import { useDuties } from '@/features/duties/hooks';
import { DutyStats } from '@/features/duties/DutyStats';
import { useEntries } from '@/features/habits/entryHooks';
import { useActiveHabits, useHabits } from '@/features/habits/hooks';
import { useSettings, useToday } from '@/features/settings/hooks';
import { Tabs, type TabDef } from '@/ui/Tabs';

const EMPTY: ValuesByDate = new Map();
const earlier = (a: string, b: string) => (a < b ? a : b);
const later = (a: string, b: string) => (a > b ? a : b);

type Tab = 'overview' | 'connections' | 'habits' | 'duties' | 'goals';
const TABS: TabDef<Tab>[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'connections', label: 'Connections' },
  { key: 'habits', label: 'Habits' },
  { key: 'duties', label: 'Duties' },
  { key: 'goals', label: 'Goals' },
];

/** URL params that belong to one tab, dropped when leaving it. */
const TAB_PARAMS: Partial<Record<Tab, readonly string[]>> = {
  habits: ['category'],
  connections: ['when', 'look', 'lag'],
};
const OWN_PARAMS = Object.values(TAB_PARAMS).flat();

/**
 * /analytics (ANL-8): five tabs. Overview has What changed (TRND-4); Connections the
 * strongest connections and Compare (CORR-6..9); Habits a card per habit,
 * filtered by category; Duties the duty stats (DUTY-13), only when there are duties; Goals
 * the goal summary (ANL-4). Habits and Duties have the period picker. The tab, the category
 * and the period live in the URL, so going back restores them; switching tabs keeps the period.
 */
export function AnalyticsPage() {
  const today = useToday();
  const { week_start } = useSettings();
  const [params, setParams] = useSearchParams();
  // All time starts at the first start date of any habit, archived ones included (ANL-6).
  const all = useHabits();
  const earliest = all.data?.reduce<string | undefined>(
    (min, h) => (!min || h.startDate < min ? h.startDate : min),
    undefined,
  );
  // Deleting a day's duties deletes their history (DUTY-4): duty stats exist only with duties.
  // While they load the tab stays, so a link to it doesn't fall back to Overview.
  const duties = useDuties();
  const tabs = TABS.filter((t) => t.key !== 'duties' || duties.isPending || !!duties.data?.length);
  const asked = params.get('tab');
  const tab: Tab = tabs.find((t) => t.key === asked)?.key ?? 'overview';
  // CORR-6: Connections looks at the last 90 days until a period is picked; it isn't written to
  // the URL, so the other tabs keep their default month.
  const period: Period =
    tab === 'connections' && !params.has('period')
      ? { kind: 'custom', range: last90Days(today) }
      : periodFromParams(params, today, week_start, earliest);

  /** Sets URL params, keeping the others (the period across tabs). */
  const update = (patch: Record<string, string | null>) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const [k, v] of Object.entries(patch)) {
          if (v === null) next.delete(k);
          else next.set(k, v);
        }
        return next;
      },
      { replace: true },
    );
  const setPeriod = (p: Period) =>
    setParams(
      (old) => {
        const next = new URLSearchParams(periodParams(p));
        for (const k of ['tab', ...OWN_PARAMS]) if (old.has(k)) next.set(k, old.get(k)!);
        return next;
      },
      { replace: true },
    );
  const picker = <PeriodPicker period={period} onChange={setPeriod} today={today} earliest={earliest} />;

  return (
    <section className="stack analytics">
      <h1 className="page-title">Analytics</h1>
      <Tabs
        label="Analytics"
        tabs={tabs}
        selected={tab}
        onSelect={(t) =>
          update({
            tab: t,
            ...Object.fromEntries(
              OWN_PARAMS.filter((k) => !TAB_PARAMS[t]?.includes(k)).map((k) => [k, null]),
            ),
          })
        }
      >
        {tab === 'overview' && <Overview habits={all.data} today={today} />}
        {tab === 'connections' && (
          <>
            {picker}
            <ConnectionsTab range={period.range} today={today} />
          </>
        )}
        {tab === 'habits' && (
          <>
            {picker}
            <HabitsTab
              period={period}
              today={today}
              category={params.get('category')}
              onCategory={(c) => update({ category: c })}
            />
          </>
        )}
        {tab === 'duties' && (
          <>
            {picker}
            <DutiesTab period={period} today={today} />
          </>
        )}
        {tab === 'goals' && <GoalSummary />}
      </Tabs>
    </section>
  );
}

/** Overview (TRND-4): What changed, over its own 120 days; trends always look at today. */
function Overview({ habits, today }: { habits: Habit[] | undefined; today: ISODate }) {
  const { week_start } = useSettings();
  const entries = useEntries({ from: trendStart(today), to: today });
  const byHabit = useMemo(() => valuesByHabit(entries.data ?? []), [entries.data]);
  const changed = useMemo(
    () => whatChanged(habits ?? [], byHabit, today, { weekStart: week_start }),
    [habits, byHabit, today, week_start],
  );
  const byId = useMemo(() => new Map((habits ?? []).map((h) => [h.id, h])), [habits]);
  if (!habits || entries.isPending) return <p className="muted">Loading…</p>;
  return <WhatChanged trends={changed} habits={byId} />;
}

/** `none` in the URL: habits without a category. */
const NONE = 'none';

/**
 * Habits (ANL-1..3, ANL-8): a card per habit active in the period, with its stats next to
 * the previous period's, its trend and a chart. A category dropdown narrows them: All, each
 * category with active habits in the categories' order, then No category when needed.
 */
function HabitsTab({
  period,
  today,
  category,
  onCategory,
}: {
  period: Period;
  today: ISODate;
  category: string | null;
  onCategory(category: string | null): void;
}) {
  const ids = useId();
  const { week_start, date_format } = useSettings();
  const previous = comparisonPeriod(period);
  // Habits active at any point in the period (archived ones too, when they were active then),
  // and one query for the entries of both periods and the last 120 days the trends read.
  const habits = useActiveHabits(period.range);
  const entries = useEntries({
    from: earlier(previous?.range.from ?? period.range.from, trendStart(today)),
    to: later(period.range.to, today),
  });
  const { data: categories = [] } = useCategories();
  const byHabit = useMemo(() => valuesByHabit(entries.data ?? []), [entries.data]);
  const list = habits.data ?? [];

  const used = new Set(list.map((h) => h.categoryId ?? NONE));
  const options = [
    ...categories.filter((c) => used.has(c.id)).map((c) => ({ value: c.id, label: c.name })),
    ...(used.has(NONE) ? [{ value: NONE, label: 'No category' }] : []),
  ];
  // A category with nothing in this period falls back to All, so changing the period never
  // shows an empty list by accident.
  const chosen = options.some((o) => o.value === category) ? category : null;
  const shown = chosen ? list.filter((h) => (h.categoryId ?? NONE) === chosen) : list;
  const name = periodLabel(period, date_format);
  const previousName = previous ? periodLabel(previous, date_format) : '';

  return (
    <>
      {/* The tab names the panel on screen; the heading keeps the outline (card titles are h3). */}
      <h2 className="sr-only">Habits</h2>
      {list.length > 0 && options.length > 0 && (
        <div className="field analytics-category">
          <label htmlFor={`${ids}-cat`}>Category</label>
          <select id={`${ids}-cat`} value={chosen ?? ''} onChange={(e) => onCategory(e.target.value || null)}>
            <option value="">All</option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {habits.isPending || entries.isPending ? (
        <p className="muted">Loading…</p>
      ) : habits.error || entries.error ? (
        <p className="error">Couldn't load the stats.</p>
      ) : list.length === 0 ? (
        <p className="small muted">No habits were active in this period.</p>
      ) : (
        <div className="stats-grid">
          {shown.map((h) => (
            <HabitStatsCard
              key={h.id}
              habit={h}
              period={period}
              periodName={name}
              previous={previous}
              previousName={previousName}
              trend={trendOf(h, byHabit.get(h.id) ?? EMPTY, today, { weekStart: week_start })}
              values={byHabit.get(h.id) ?? EMPTY}
              today={today}
            />
          ))}
        </div>
      )}
    </>
  );
}

function DutiesTab({ period, today }: { period: Period; today: ISODate }) {
  const { date_format } = useSettings();
  const previous = comparisonPeriod(period);
  return (
    <DutyStats
      period={period}
      periodName={periodLabel(period, date_format)}
      previous={previous}
      previousName={previous ? periodLabel(previous, date_format) : ''}
      today={today}
    />
  );
}
