# Life DB V2.2 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V1 design](../v1/design.md) (Goals) · [V1.6 design](../v1.6/design.md) §5 (export format chain) · [V2.0 design](../v2.0/design.md) (measure, trends)

## 1. Overview

```text
Goal page                                  Analytics › Goals tab
  Pace: sentence + verdict                   summary + Pace column, Behind first
  progress chart (dashed assumed start)
  milestones (Overdue) · linked habits (30-day measure, trend)
        │
  src/domain/services/
    pace.ts       GoalPaceRules, amountSeries, amountOn, paceOf, overdueMilestones (pure, NFR-31)
    measure.ts    (V2.0) measureOf · trends.ts (V2.0) trendOf: reused for linked habits
        │
  GoalRepository: progressHistory, recording on create/update (new)
  goal_progress table (migration 0005) + startup backfill, export format 3
```

## 2. Data

### 2.1 Schema (migration `0005_goal_progress.sql`)

```sql
CREATE TABLE goal_progress (
  id          TEXT PRIMARY KEY,                -- naturalId('goal_progress', goal_id, mode, date)
  goal_id     TEXT NOT NULL REFERENCES goals(id),
  mode        TEXT NOT NULL CHECK (mode IN ('numeric','manual')),
  date        TEXT NOT NULL,                   -- logical date of the change (SET-4)
  value       REAL NOT NULL,                   -- numeric: current value; manual: 0–100
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE UNIQUE INDEX ux_goal_progress ON goal_progress(goal_id, mode, date);
```

- **Natural ID**, so a day's later change overwrites the same row (`INSERT … ON CONFLICT(id) DO UPDATE`), and two devices that changed the same goal on the same day merge to one row by last change.
- `NaturalIdKind` gains `'goal_progress'`.
- `schemaVersion` becomes **5**.

### 2.2 Seeding existing goals (GOAL-8 upgrade)

Migrations are plain SQL run in one transaction, and SQL can't compute UUID v5 natural IDs. So the seed is a TypeScript step, `backfillGoalProgress(driver, clock)` in `src/data/sqlite/`, called by `boot.ts` right after `migrate()`:

- It inserts one point for each live goal that has **no live `goal_progress` row at all** and has an amount in its current mode (`progress_mode = 'numeric'` with `progress_current` set, or `'manual'` with `progress_manual` set), dated `substr(updated_at, 1, 10)`.
- It is **idempotent**: once a goal has a point, it is skipped. Running it on every start costs one query and also finishes a backfill an earlier start didn't complete. New goals never need it, since the repository records their first point (§2.3).
- It runs in its own transaction.

### 2.3 Types and repository

```ts
interface GoalProgressPoint { goalId: UUID; mode: 'numeric' | 'manual'; date: ISODate; value: number }

interface GoalRepository {
  // …V1 methods
  /** Live points, oldest first. */
  progressHistory(goalId: UUID, mode: 'numeric' | 'manual'): Promise<GoalProgressPoint[]>;
  /** For the Goals tab: every live point of the given goals, one query. */
  progressHistoryFor(goalIds: UUID[]): Promise<GoalProgressPoint[]>;
}
```

- **Recording** is inside the repository, in the same transaction as the change: `create` with `progressCurrent` or `progressManual` set, and `update` whose patch changes `progressCurrent` (numeric) or `progressManual` (manual), record a point for that mode at today's logical date. The UI doesn't call anything new.
- **Switching mode** to numeric or manual records a point for the new mode when it has an amount, so a goal moved to numeric with a kept value starts its history that day.
- A patch that sets the same value as before records nothing.
- `remove` soft-deletes the goal's points with its milestones (GOAL-7).

### 2.4 Export (format 3)

- `EXPORT_TABLES.goalProgress` (`sql: 'goal_progress'`, ref `goalId`), the `goalProgress` array, `EXPORT_FORMAT = 3`.
- `upgradeFormat2To3(raw)` adds `goalProgress: raw.goalProgress ?? []`. `importFile` applies 1→2 then 2→3, as V1.6 §5 planned.
- Merge and replace work like other natural-ID rows.

## 3. Domain (`pace.ts`)

### 3.1 Rules

```ts
interface GoalPaceRules {
  windowDays: number;    // PACE-2; V2.2: 90
  minDays: number;       // PACE-4; V2.2: 14
  aheadShare: number;    // PACE-4; V2.2: 0.10
}
export const DEFAULT_GOAL_PACE_RULES: GoalPaceRules
```

Every function takes `rules`. A Settings page later only has to build one and pass it.

### 3.2 Amount over time (PACE-2)

```ts
interface AmountPoint { date: ISODate; amount: number; assumed: boolean }
goalStart(goal): ISODate                 // startDate ?? logical date of createdAt
goalTargetAmount(goal): number | null    // numeric target (> 0), 100, or milestone count; null: nothing to measure
amountSeries(goal, history, today): AmountPoint[]
amountOn(series, date): number           // linear between points; 0 before the first
```

- **Numeric and manual:** `{ goalStart, 0, assumed: true }`, then each history point of the current mode (`assumed: false`), then `{ today, current amount }`. A point dated before the goal start moves the start point earlier, so the series never goes back in time.
- **Milestones:** `{ goalStart, 0 }`, then one step per completion date (the count on that day), then today. No points are assumed: completion dates are real.
- `amountOn` interpolates linearly between the two points around `date`.

### 3.3 Pace and verdict (PACE-2..4)

```ts
type Verdict = 'reached' | 'not-enough-data' | 'behind' | 'on-track' | 'ahead';

interface GoalPace {
  goalId: UUID;
  amount: number;
  target: number;
  window: { from: ISODate; to: ISODate; days: number };
  perDay: number | null;            // null with not-enough-data or reached
  estimatedFinish: ISODate | null;  // null when perDay is 0 or null
  verdict: Verdict;
  reason?: 'past-target-date' | 'no-progress' | 'finish-after-target';  // with behind
}

paceOf(goal, history, today, rules): GoalPace | null   // null: no pace (PACE-1)
overdueMilestones(goal, today): Milestone[]            // PACE-5
```

1. `null` unless status `active`, `targetDate` set and `goalTargetAmount` not null.
2. `reached` when `amount ≥ target`.
3. `not-enough-data` when `today − goalStart < minDays`.
4. Window: `from = max(goalStart, today − (windowDays − 1))`, `to = today`.
5. `perDay = (amount − amountOn(series, from)) / days`.
6. `behind` with `past-target-date` when `targetDate < today`; with `no-progress` when `perDay ≤ 0`.
7. `estimatedFinish = today + ceil((target − amount) / perDay)`.
8. `behind` (`finish-after-target`) when `estimatedFinish > targetDate`; `ahead` when `targetDate − estimatedFinish ≥ aheadShare × (targetDate − goalStart)`; otherwise `on-track`.

### 3.4 Wording (`src/features/goals/paceText.ts`)

- **Rate:** from `perDay`: `≥ 1` → "2.3 a day"; `× 7 ≥ 1` → "1.5 a week"; `× 30 ≥ 1` → "4 a month"; otherwise "1 every N weeks" (N = round(1 / (perDay × 7))) up to 8 weeks, then "1 every N months". Numeric goals add their unit ("1.4 books a month", "1 book every 6 weeks"), manual goals use "%" ("1.9% a week"), milestone goals say "milestone".
- **Finish:** more than 60 days away → "around Feb 2027", otherwise the date. "before / after your target date (…)" follows.
- **Behind reasons:** "past its target date (Dec 31, 2026)", "no progress in the last 90 days".

## 4. UI

### 4.1 Goal page

```text
Read 20 books                                     Active · target Jun 30, 2027
Pace
  7 of 20 books · about 1.4 books a month over the last 90 days ·
  at this pace, done around Sep 2027, after your target date (Jun 30, 2027) · Behind
  ┌──────────────────────────────────────────────┐
  │ - - - - -╱‾‾‾╱‾‾‾‾╱      ┊ target date        │  ── 20 (target)
  └──────────────────────────────────────────────┘
Milestones   …  "Finish book 10"  Overdue (Oct 1)
Linked habits
  Read   done 70% of scheduled days (30 days) · ↘ down from 85%     History →
```

- **Chart** (`ProgressChart.tsx`): SVG line over `amountSeries`, the `assumed` segment dashed, a horizontal line at the target, a vertical marker at the target date when it falls inside the range. Its x-axis runs from the goal start to `max(today, targetDate)`. *Show as table* lists the points with "assumed" on the first. Keyboard readout as in `BarChart`.
- **Linked habits:** one `entries.forRange(last 30 + 120 days)` query for the goal's linked habits; `measureOf` for the 30 days and `trendOf` for the chip (`TrendChip`, V2.0).

### 4.2 Goals tab

- `GoalSummary` gains the Pace column: verdict word, estimated finish, "2 overdue". One `progressHistoryFor(activeGoalIds)` query.
- Default order as PACE-8 by verdict, stable within a verdict (existing order).

## 5. Testing

- **Migration and backfill:** the table and index; `backfillGoalProgress` adds one point per numeric or manual goal with an amount, dated from `updated_at`, with its natural ID; nothing for milestone goals, goals without an amount, or goals that already have a point; a second run changes nothing.
- **Repository:** create and update record points at the logical date; two updates in a day leave one row; same-value updates record nothing; mode switching keeps both histories; remove soft-deletes points.
- **Transfer:** NFR-14 round trip with `goalProgress`; format 1 and 2 files import with an empty history; merge of points from two devices.
- **`pace.test.ts`:**
  - `amountSeries` for each mode, the assumed start, a point before the goal start;
  - `amountOn` interpolation;
  - every verdict and reason, the 14-day minimum, the 90-day window and a younger goal's shorter window (the straight-line fallback);
  - the ahead boundary at 10% of the span;
  - goals without a pace (status, no target date, no target);
  - custom `GoalPaceRules`;
  - `overdueMilestones`.
- **`paceText.test.ts`:** every rate unit, units per mode, finish wording around 60 days.
- **Components (jsdom + axe):** the Pace sentence per mode, the chart's table view and dashed assumed part, Overdue markers, linked habits with measure and trend, the Goals tab column and order.
- **Perf:** NFR-30 on the NFR-1 dataset plus 50 goals with 3 years of history.

## 6. Open questions

None at the moment. The 90-day window, the 14-day minimum and the 10% ahead margin are fixed by PACE-2 and PACE-4 through `DEFAULT_GOAL_PACE_RULES`.
