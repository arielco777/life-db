# Life DB V1.2.6 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V2.0 design](../v2.0/design.md) (measure, trends, history) · [V2.1 design](../v2.1/design.md) §2.5 (chunked computation)

## 1. Overview

```text
/timeline  TimelinePage
  filters (kinds, category; in the URL)
  year ▸ month ▸ items  (2 years first, more on scroll / "Show earlier years")
        │
  src/domain/services/timeline.ts   (pure, NFR-36)
    timelineItems(input, today, opts): TimelineItem[]
      events · goals + milestones · habits · records (history.ts) · changes (measure.ts + trends.ts)
        │
  habits.list({ includeArchived }) · goals.list() · lifeEvents.list() · categories.list()
  entries.forRange(earliest habit start … today)   (one query, like All time analytics)
```

No schema, migration, export or Rust change.

## 2. Domain (`timeline.ts`)

### 2.1 Items

```ts
type TimelineKind = 'event' | 'goal' | 'habit' | 'record' | 'change';

type TimelineItem =
  | { kind: 'event'; date: ISODate; eventId: UUID; name: string; from: ISODate; to?: ISODate; ongoing: boolean; categoryId?: UUID }
  | { kind: 'goal'; what: 'started' | 'completed'; date: ISODate; goalId: UUID; title: string; categoryId?: UUID }
  | { kind: 'goal'; what: 'milestone'; date: ISODate; goalId: UUID; title: string; milestone: string; categoryId?: UUID }
  | { kind: 'habit'; what: 'started' | 'ended' | 'archived'; date: ISODate; habitId: UUID; name: string; categoryId?: UUID }
  | { kind: 'record'; what: 'streak'; date: ISODate; habitId: UUID; length: number; unit: 'day' | 'week'; from: ISODate; categoryId?: UUID }
  | { kind: 'record'; what: 'day'; label: 'best' | 'highest'; date: ISODate; habitId: UUID; value: number; categoryId?: UUID }
  | { kind: 'record'; what: 'month'; label: 'best' | 'highest'; month: ISOMonth; habitId: UUID; measure: number; categoryId?: UUID }
  | { kind: 'change'; month: ISOMonth; habitId: UUID; value: number; baseline: number; score: number;
      direction: 'up' | 'down'; towardTarget: boolean | null; categoryId?: UUID };

timelineItems(input: TimelineInput, today: ISODate, opts: { weekStart: WeekStart }): TimelineItem[]
```

- Sorted newest first. Month items sort at the end of their month (`<month>-31` as their sort key), after that month's dated items. Within a day: event, goal started, goal completed, milestone, habit, record (TIME-2).
- Nothing dated after today (TIME-2, TIME-3).
- `TimelineInput` is `{ habits, goals, events, valuesByHabit }`. It's plain data, so the function is unit-tested without a database.

### 2.2 Sources

| Items | Rule | Reuses |
| --- | --- | --- |
| event | one per event on `startDate`; `ongoing` when `endDate` is missing or after today, and it lasts more than a day | — |
| goal started | `startDate ?? createdAt` (logical date) | `goalStart` (V2.2 `pace.ts`) |
| goal completed | `completedAt` when set | — |
| milestone | each milestone's `completedAt` | — |
| habit | `startDate`; `endDate`; `archivedAt` date when there's no `endDate` | — |
| record streak / day | `records(habit, values, opts)`; streak dated `longest.to`; day from `highest` (or `lowest` for `at_most` with a target, so "best" follows the direction) | `history.ts` |
| record month | `bestWorstMonths(habit, monthMeasures(…))` → its `best`; label `best` or `highest` | `history.ts` |
| change | §2.3 | `measure.ts`, `trends.ts` |

### 2.3 Changes (TIME-7)

```ts
monthChanges(habit, values, today, opts): ChangeItem[]   // before the per-month cut
```

For each calendar month `M` with `M < currentMonth` and `M` inside the habit's `lifetime`:
1. `current = measureOf(habit, values, monthRange(M))`;
2. `baseline = measureOf(habit, values, { from: firstDay(M − 3), to: lastDay(M − 1) } ∩ lifetime)`;
3. skip when either `basis < MIN_BASIS` (10) or either value is null;
4. `score = changeScore(habit, current.value, baseline.value)`; keep when `score ≥ STEADY_BELOW` (0.10);
5. `direction` from the sign; `towardTarget` as `trendOf` computes it (`at_least` and up, or `at_most` and down).

Then, over all habits, group by month and keep the top 3 by score (ties: `habit.sortOrder`).

**Cost:** 30 habits × 60 months = 1,800 pairs of `measureOf`, each linear in at most ~120 days. Month ranges can be computed in one pass per habit over its sorted values. Like V2.1's strongest connections, the computation runs in `setTimeout` chunks per habit, so the page stays responsive (NFR-35).

## 3. UI

### 3.1 Route and navigation

- `/timeline` → `TimelinePage` (`src/features/timeline/`).
- `NAV_GROUPS` Review: `item('/analytics', 'Analytics', '∿'), item('/timeline', 'Timeline', '⋮')`. The drawer uses the same groups.

### 3.2 Layout

```text
Timeline
Kinds  [x] Events [x] Goals [x] Habits [x] Records [x] Changes     Category [ All ▾ ]

2026
  December
    Dec 20   ✦ Event    Christmas with family · Dec 20–26
    Dec 3    ◎ Goal     Completed Run a 10k
  November
    Nov 14   ✓ Habit    Started Meditation
    Nov 30   ★ Record   Best Exercise month: done 93% of scheduled days
    Nov      ∿ Change   Sleep: 6.4 h a night on average in November 2026, down from 7.1 h
                        in the 3 months before · away from your target
2025
  …
[ Show earlier years ]
```

- Year: `<h2>`; month: `<h3>`; items: `<ul>` per month. Each item: `<time>`, the kind word with an `aria-hidden` symbol, the sentence with the subject linked (`/events/:id`, `/goals/:id`, `/habits/:id`, records and changes to `/habits/:id#history`).
- Sentences come from `timelineSentence(item, names)` in `src/features/timeline/timelineText.ts`, using `format.ts`, `dateFormat.ts` and V2.0's `measurePhrase` for values and units.
- **Loading by year** (TIME-9): the items are computed once; the page renders the years `≥ currentYear − 1` first, then one more year each time an `IntersectionObserver` sentinel near the end becomes visible, or the button is pressed.
- **Filters** (TIME-8): applied to the computed items, so they're instant. `kinds` and `category` are read from and written to the URL with `useSearchParams`, as Analytics does. The category dropdown lists only categories with items.

### 3.3 Data

- `useTimeline()` loads habits (archived included), goals with milestones, events, categories and one `entries.forRange` over all habit lifetimes, through TanStack Query, then memoises `timelineItems` per `(data, today)`.
- Entries use `useEntries` over the same range as *All time* analytics (the earliest habit start, archived included, to today), so the two share the cache when their ranges match.

## 4. Testing

- **`timeline.test.ts`:**
  - each source: events (one-day, range, ongoing, future excluded), goals (start or creation date, completion, milestones, deleted excluded), habits (start, end, archived without an end date);
  - records: streak dated at its end, best vs highest day by direction, best month;
  - changes: the 3-month baseline, the 10-day minimum on each side, the 0.10 boundary, the current month excluded, `towardTarget`, the top-3 cut per month and its tie rule, archived habits included;
  - ordering within a day and month items closing their month; nothing after today.
- **`timelineText.test.ts`:** a sentence per item type, with units and targets.
- **Components (jsdom + axe):** the empty state; year and month headings; the filters in the URL and "Nothing matches these filters."; the first two years, then more on *Show earlier years*; links to the right pages; the Review group with Timeline in the sidebar and the drawer.
- **Perf:** NFR-35 on the NFR-1 dataset plus 50 goals with history: first two years, an older year, a filter change.

## 5. Open questions

None at the moment. The 3-month baseline, the 10-day minimum, the 0.10 threshold and the top 3 per month are fixed by TIME-7.
