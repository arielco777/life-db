# Life DB V1.2.4 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V1 design](../v1/design.md) (daily view) · [V2.2 design](../v2.2/design.md)

## 1. Where the time goes

`DayGoals` (`src/features/goals/DayGoals.tsx`) receives `valuesByHabit`, a `Map` that `useDay` rebuilds with `useMemo` whenever `entries.data` changes. An optimistic save changes `entries.data`, so:

1. `valuesByHabit` is a new `Map` on every save;
2. `DayPage` re-renders `DayGoals` with it;
3. `DayGoals` rebuilds its whole list inline and renders every row, each with its linked habits' statuses and a `ProgressBar`.

With ~110 rows that is ~110 `ProgressBar`s and ~220 status lines per save, all identical except the rows that link the saved habit. A day switch pays the same cost once for the new date.

## 2. Domain

```ts
// src/domain/services/dayGoals.ts (pure)
interface DayGoal { goal: Goal; habitIds: UUID[] }   // linked habits active on the date, in the goal's order
dayGoals(goals, habitsOnDay, month: ISOMonth): DayGoal[]
```

- Same filter as today: `status === 'active'` and at least one linked habit among `habitsOnDay`.
- **Order** (DAY-6): `goal.months.includes(month)` first, then priority (`high` > `medium` > `low`), then `sortOrder`.
- Unit-tested on its own; the component only slices it.

## 3. UI

### 3.1 Section (`DayGoals.tsx`)

```text
Goals (5 of 23)
  Read 20 books            Read: 24 pages            ▓▓▓▓▓░░░ 7 / 20 books
  …4 more rows
  [ Show 18 more goals ]
```

- `const list = useMemo(() => dayGoals(goals, habits, monthOf(date)), [goals, habits, date])`. It no longer depends on `valuesByHabit`, so a save doesn't rebuild it.
- `expanded` lives in a small session store (a module-level value read through `useSyncExternalStore`), so it survives day switches and resets on restart (DAY-6).
- Renders `list.slice(0, expanded ? list.length : 5)`. The rest aren't mounted.
- The button: `<button type="button" aria-expanded={expanded} aria-controls="day-goals-list">`. The title shows "(5 of N)" only when `N > 5` and collapsed.

### 3.2 Rows (`DayGoalRow`, memoised)

```ts
const DayGoalRow = memo(function DayGoalRow(props: {
  goal: Goal;
  habits: Habit[];                       // the row's linked habits on the date
  values: readonly (number | undefined)[];  // each one's value on the date, same order
  date: ISODate;
}) { … }, rowPropsEqual);
```

- The parent computes `values` per row from `valuesByHabit` at render time: a cheap lookup of 1–3 numbers per row.
- `rowPropsEqual` compares `goal` and `date` by identity, and `habits` and `values` element by element. Saving Habit 1 changes `values` only for rows that link Habit 1, so only those rows re-render (DAY-7).
- `goal` identity is stable across saves: entry saves don't touch the goals query. A goal edit does change it, and that row re-renders, as it should.
- `ProgressBar` stays inside the row and re-renders only with it.

### 3.3 The habits section

No change in behaviour. If NFR-33's save budget is still missed after §3.2, the same technique applies to habit rows (`memo` with the row's values compared by element), but measurements put the goals section as the cause.

## 4. Why not other options

| Option | Why not |
| --- | --- |
| Only goals marked for this month | Hides goals that do link today's habits. The user picked them through GOAL-5. Month goals come first instead |
| Group by category, collapsed | More clicks for the common case of a handful of goals, and the expanded case is still the full list |
| Virtualised list | The section sits in the middle of a scrolling page. Windowing would complicate keyboard order and the page layout for a list that memoisation keeps cheap |
| A hard cap with no way to see the rest | Loses information. "Show N more" costs one click |

## 5. Testing

- **`dayGoals.test.ts`:** the filter (status, linked habits on the date, habits in the goal's order); the order (month goals, then priority, then sort order).
- **`DayGoals.test.tsx` (jsdom + axe):**
  - 5 shown, "Show N more goals", the "(5 of N)" title; under 6 goals, no button and no count;
  - expanding mounts the rest; collapsing unmounts them; `aria-expanded` and focus on the button;
  - expansion kept across a day switch;
  - **render count (DAY-7):** wrap `DayGoalRow` with a test counter (or React's `<Profiler>`), save Habit 1, and assert that exactly the rows linking Habit 1 rendered again.
- **Perf (`tests/screens.perf.test.tsx`), NFR-33:** a new daily-view test seeded with `seedLargeDataset(driver, { manyLinkedGoals: 50 })`: 50 extra active goals, each linked to 2 habits. It measures the day switch and the save shown, collapsed and expanded, against NFR-1's budgets with the suite's usual CI slack. The option is its own seed flag, independent of `goalsWithHistory`, so the shared defaults (PR #121) can't drop it.

## 6. Open questions

None at the moment. The cap of 5 is fixed by DAY-6. Change it there if it feels wrong in use.
