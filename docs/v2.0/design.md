# Life DB V2.0 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V1 design](../v1/design.md) §6.8 (Analytics). References like "V1 §6.8" point there.

## 1. Overview

V2.0 is computation and presentation only:

```text
Analytics page                         Habit page
  What changed · period picker           Trend · History
  cards: stats, chart, trend, History →    lifetime chart · years · best/worst · records
        │                                      │
  src/domain/services/  (pure, unit-tested; the facts V4 will reuse, NFR-23)
    series.ts   chartSeries (+ month buckets), rollingAverage
    measure.ts  measureOf: the one number per habit per span
    trends.ts   trendOf, whatChanged
    history.ts  yearSummaries, monthMeasures, bestWorstMonths, records
    stats.ts    computeStats (V1, unchanged; history reuses it per year)
        │
  EntryRepository.forRange  (V1, unchanged)
```

- **No schema, migration, export or Rust change.**
- **One measure for everything.** `measureOf` defines the number that trends, best/worst months and *What changed* compare. It is built on `computeStats`, so it always agrees with the stats on the cards.

## 2. Domain

### 2.1 Measure (`measure.ts`)

```ts
interface Measure {
  value: number | null;   // null when nothing to measure
  /** Logged days; for yes/no habits, scheduled days (what the 10-day minimum counts). */
  basis: number;
}
measureOf(habit, values, range, opts): Measure
```

| Type | `value` | `basis` |
| --- | --- | --- |
| yes/no | `completion` from `computeStats` (0–1) | `expected` |
| number | `average` (per logged day) | `daysLogged` |
| duration | `averagePerCalendarDay` (per active day) | `daysLogged` |
| rating | `average` | `daysLogged` |

### 2.2 Trends (`trends.ts`, TRND-2)

```ts
interface Trend {
  habitId: UUID;
  recent: { range: DateRange; measure: Measure };    // today − 29 … today
  baseline: { range: DateRange; measure: Measure };  // today − 119 … today − 30
  status: 'up' | 'down' | 'steady' | 'not-enough-data';
  /** 0–1, TRND-2; null with not-enough-data. */
  score: number | null;
  /** With a target: does the change move toward it? null without a target or when steady. */
  towardTarget: boolean | null;
}
trendOf(habit, values, today, opts): Trend
whatChanged(habits, valuesByHabit, today, opts): Trend[]   // TRND-4: top 5 by score
```

- **Not enough data:** `recent.basis < 10`, `baseline.basis < 10`, or `habit.startDate > baseline.range.from`.
- **Score:** yes/no `|r − b|`; rating `|r − b| / (max − min)`; number and duration `|r − b| / max(r, b)` (0 when both are 0).
- **Status:** `score < 0.10` → steady, else the sign of `r − b`.
- **Toward target:** `at_least` and up, or `at_most` and down.
- **The 120 days of entries** for all habits come from one `entries.forRange` query. Analytics already loads the period plus the previous one; it adds this window to the union, so a month view still uses one query.
- **The percentage in the label** (TRND-3, "Up 12%"): yes/no shows the points difference ("Up 14 points"); the others show the relative change `(r − b) / b` when `b > 0`, or "Up from none" when `b = 0`.

### 2.3 History (`history.ts`, HIST)

```ts
lifetime(habit, today): DateRange            // startDate … min(endDate ?? today, today)
yearSummaries(habit, values, opts): YearSummary[]
  // one per calendar year of the lifetime, newest first: computeStats over the year ∩ lifetime,
  // plus { partialFrom?: ISODate, partialTo?: ISODate } for the HIST-2 "from Mar 14" / "so far" note
monthMeasures(habit, values, opts): { month: ISOMonth; measure: Measure }[]
bestWorstMonths(habit, months): { best, worst, labels: 'best-worst' | 'highest-lowest' } | null
  // months with basis ≥ 10; null when fewer than 2 qualify (HIST-3)
records(habit, values, opts): Records
  // yes/no: longest streak { length, unit, from, to } (V1's streaks(), with its dates)
  // others: { highest: { value, date }, lowest: { value, date }, labels }
```

- **Direction** (HIST-3, HIST-4) comes from one helper, `betterIsHigher(habit): boolean | null`: `true` for `at_least`, `false` for `at_most`, `null` without a target. `null` selects the neutral labels.
- **Ties:** the most recent month or day wins, so the answer stays stable as old data doesn't change.
- `streaks()` in `stats.ts` returns lengths only. It gains an optional variant that returns the longest run's first and last index, so `records` can give dates. `computeStats` is unchanged.

### 2.4 Series (`series.ts`, ANL-7, TRND-1)

- `chartSeries` gains the `month` unit: day ≤ 62 days, week ≤ 730, month above. Month buckets are calendar months clipped to the range, rolled up with `aggregate()` like weeks.
- `rollingAverage(buckets, window): (number | null)[]`: for each bucket, the mean of the non-empty values among it and the `window − 1` before it, or `null` when fewer than `ceil(window / 2)` have a value. Windows: day 7, week 4, month 3.
- Not computed for daily yes/no charts (TRND-1).

## 3. UI

### 3.1 Analytics page

```text
Analytics
┌ What changed ─────────────────────────────────────────────┐
│ ↘ Sleep: 6.4 h a night on average in the last 30 days,     │
│   down from 7.1 h.                                         │
│ ↗ Reading: 32 min a day in the last 30 days, up from 18.   │
└────────────────────────────────────────────────────────────┘
[ Week | Month | Year | Custom | All time ]   ‹ August 2026 ›

┌ Sleep ──────────────────────── ↘ Down 10% · last 30 days vs 90 before ┐
│ stats table (period vs previous)                                       │
│ ▂▃▅▃▂▅▆▃▂▁▂ with ── rolling average                                   │
│                                                         History →     │
└────────────────────────────────────────────────────────────────────────┘
```

- **What changed** (TRND-4): a `<section>` with an `h2`, above the period picker. Its sentences come from `whatChangedSentence(trend, habit)` in `src/features/analytics/`, which formats values with the existing `format.ts` helpers and the habit's unit.
- **All time** (ANL-6): `PeriodKind` gains `'all'`. `periodFromParams` reads `period=all`, and its range is `{ from: min(habit.startDate), to: today }` over all habits, archived included. `comparisonPeriod` returns `null` for it, and the stats table shows "—" in that column. The ‹ › arrows are hidden.
- **Card** (TRND-3): the trend chip in the card header, with the arrow `aria-hidden` and the words as text. "Toward your target" or "away from your target" follows when `towardTarget` isn't null. *History →* links to `/habits/:id#history`.

### 3.2 Habit page

The existing page keeps its sections and gains, after the current stats card:

```text
Trend      ↘ Down 10% · last 30 days vs the 90 before · away from your target

History    (since Mar 14, 2022)
  ▁▂▃▅▆▅▃▂▃▅▆▇▆▅ … monthly bars + ── rolling average
  Year   Done / expected   Completion   Longest streak
  2026   148 / 190 so far  78%          21 days
  2025   …
  Best month  Jun 2025 · 93%      Worst month  Jan 2024 · 41%
  Longest streak ever  34 days · May 3 – Jun 5, 2025
```

- One `forRange(lifetime, [habit.id])` query (about 1,800 rows at most).
- The history section has `id="history"`, so the Analytics link scrolls to it.
- The year table is a real `<table>` with a caption. Partial years carry their note in the year cell.

### 3.3 Chart (`BarChart.tsx`)

- **Month labels:** `dateLabel` handles month buckets ("Aug 2026").
- **Rolling line:** an optional `line?: (number | null)[]` prop draws an SVG `<path>` over the bars, broken where values are `null`, in the ink color at reduced opacity, 2 px. It uses the bars' scale.
- **Reading it** (NFR-24): the keyboard readout adds "7-day average: 7.0 h", and the table view gains a *Rolling average* column. The chart's accessible description names the line.

## 4. Performance

- **All time** for 30 habits × 5 years is about 55k entries, already within V1's query budget. `computeStats` per habit per period is linear in days. Trends use 120 days. Month buckets give about 60 bars.
- **Memoising:** `valuesByHabit`, `trendOf` and the series are memoised per `(entries data, habit, period, today)`, so changing the period recomputes only what changed.
- `npm run test:perf` gains: Analytics with *All time*, *What changed* and the habit history on the seeded NFR-1 dataset (NFR-21, NFR-22).

## 5. Testing

- **`measure.test.ts`:** each type, an empty range, rest days and N-per-week habits (it inherits `computeStats`' rules).
- **`trends.test.ts`:**
  - each type's score, including number 0 → 2 (score 1) and both 0 (steady);
  - the 0.10 boundary, and the 10-day minimum in each window;
  - a habit started inside the baseline window (not enough data);
  - `towardTarget` for `at_least` and `at_most`;
  - `whatChanged` ordering, the top-5 cut, and archived habits excluded.
- **`history.test.ts`:**
  - partial first and last years;
  - best and worst months by direction and without a target, with the 10-day minimum, fewer than 2 qualifying months, and ties going to the most recent;
  - records with dates, and week streaks for N-per-week habits;
  - an ended habit's lifetime.
- **`series.test.ts`:** month buckets and the 62 and 730-day boundaries; `rollingAverage` gaps and the half-window rule.
- **Components (jsdom + axe):**
  - *What changed* sentences and the empty state;
  - *All time* in the picker and the URL, with "—" comparisons;
  - the trend chip text with and without a target;
  - the history section;
  - the chart's line in the table view and keyboard readout.

## 6. Open questions

None at the moment. The windows (30 and 90 days), the 10-day minimum and the 0.10 threshold are fixed by TRND-2. Change them there if they feel wrong in use.
