# Life DB V2.1 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V2.0 design](../v2.0/design.md) (measure, trends) · [V2.0.1 design](../v2.0.1/design.md) (Analytics tabs)

## 1. Overview

V2.1 is computation and presentation only:

```text
Analytics › Connections tab
  period picker (default: last 90 days)
  Strongest connections: up to 5 sentences, Compare → links
  Compare: When · Look at · Timing → sentence, two bars, verdict
        │
  src/domain/services/  (pure, unit-tested, NFR-28)
    connections.ts  ConnectionRules, factorDays, outcomeDays,
                    compare, strongestConnections
    trends.ts       (V2.0) changeScore, reused for the difference score
        │
  entries.forRange · lifeEvents.overlapping · journal.tagDays (new, read-only)
```

- **No schema, migration, export or Rust change.** One new read-only repository method (§3).
- **Built to grow** (CORR-3, CORR-5): every threshold and the list of lags come from one `ConnectionRules` object. Nothing else hard-codes them.

## 2. Domain (`connections.ts`)

### 2.1 Rules

```ts
interface ConnectionRules {
  lags: readonly number[];     // CORR-3; V2.1: [0, 1]
  minDaysEachSide: number;     // CORR-5; V2.1: 14
  minScore: number;            // CORR-5; V2.1: 0.10
  maxResults: number;          // CORR-7; V2.1: 5
}
export const DEFAULT_CONNECTION_RULES: ConnectionRules
```

- Every function below takes `rules` as a parameter. The UI passes `DEFAULT_CONNECTION_RULES`.
- **A setting later** (CORR-5, option b) only needs to build a `ConnectionRules` from Settings and pass it. No function changes.
- **More lags later:** add them to `lags`. The comparison is written for any `lag ≥ 0`, the wording has a generic "n days later" form (CORR-9), and the *Timing* dropdown is built from the list.

### 2.2 Factors (CORR-1)

```ts
type FactorRef =
  | { kind: 'habit'; habitId: UUID }
  | { kind: 'event'; name: string }       // normalised: trimmed, lower-case key
  | { kind: 'tag'; tagId: UUID };

type FactorSplit = 'done' | 'target' | 'median' | 'event' | 'tag';

interface FactorDays {
  ref: FactorRef;
  split: FactorSplit;
  /** For 'median': the median value; for 'target': the target. Used by the wording. */
  threshold?: number;
  with: ReadonlySet<ISODate>;
  without: ReadonlySet<ISODate>;
  // every other date in the range is unknown
}

factorDays(ref, input, range): FactorDays | null   // null: not usable (lopsided median, no data)
```

- **Habit split:** `done` for yes/no; `target` for number and duration with `target.period === 'day'`, judged with `evaluateTarget` per day; `median` otherwise (including ratings).
- **yes/no days** come from `scheduledDays(habit, range)`, minus rest days (`isRestDay`), within the lifetime. N-per-week habits: every active day is a known day, done or not, so they use the same rule.
- **Median:** of the logged values in the range. `with` = above it, `without` = at or below. Returns `null` when the larger side has more than 80% of the logged days (CORR-1's "nearly empty").
- **Event names:** all events overlapping the range, grouped by `name.trim().toLowerCase()`. Display uses the most recent event's spelling. Each day of each event (start to end, inclusive, clipped to the range) is a `with` day; every other day of the range is `without`.
- **Journal tags:** from `tagDays` (§3). Dates with an entry: `with` if any entry that day has the tag, else `without`. Dates without entries: unknown.

### 2.3 Outcomes (CORR-2)

```ts
outcomeDays(habit, values, range): ReadonlyMap<ISODate, number>
```

yes/no: every scheduled, non-rest day in the lifetime maps to 1 or 0. Others: logged days map to their value.

### 2.4 Comparing (CORR-4, CORR-5)

```ts
interface Comparison {
  factor: FactorDays;        // ref, split, threshold
  outcomeId: UUID;
  lag: number;
  with: { average: number | null; days: number };
  without: { average: number | null; days: number };
  score: number | null;      // null: not enough data
  direction: 'higher' | 'lower' | null;   // the outcome on with days
  status: 'connection' | 'no-clear-connection' | 'not-enough-data';
  /** With a target on the outcome: are with days closer to it? null otherwise. */
  closerToTarget: boolean | null;
}

compare(factor, outcome: Habit, outcomeValues, lag, rules): Comparison
```

- For each date `d` in the outcome map: look up `d − lag` in the factor's `with` / `without` sets. Unknown → skip.
- **Score:** `changeScore(habit, withAverage, withoutAverage)` from `trends.ts` (V2.0, TRND-2), reused as is, so trends and connections can never disagree.
- **Status:** `not-enough-data` when either group has fewer than `minDaysEachSide`; `connection` when `score ≥ minScore`; otherwise `no-clear-connection`.
- **Closer to target:** for `at_least`, higher is closer; for `at_most`, lower is closer. For weekly or monthly targets on the outcome, the direction still applies (`betterIsHigher` from V2.0's `history.ts`).

### 2.5 Strongest connections (CORR-7)

```ts
strongestConnections(input, range, rules): Comparison[]
```

1. Build every usable factor once: non-archived habits, event names, tags.
2. Outcomes: non-archived habits.
3. For each factor × outcome (skipping a habit with itself) × lag in `rules.lags`, `compare`.
4. Keep `status === 'connection'`.
5. **One per pair:** group by the unordered pair {factor, outcome}; keep the highest score (ties: more days in the smaller group).
6. Sort by score, then by smaller-group days, and take `maxResults`.

**Cost:** about (30 habits + 20 event names + 30 tags) × 30 outcomes × 2 lags ≈ 4,800 comparisons. Each is a pass over the outcome's days (≤ 90 for the default period). Factor sets are built once and reused. For *All time* (≈ 1,800 days per pass) the work moves to a `setTimeout`-chunked loop, or a Web Worker if chunking isn't enough, so the page stays responsive (NFR-27).

## 3. Data

- **Entries:** one `entries.forRange(range)` for all habits, plus one day before the range so lag 1 has its first factor day.
- **Events:** `lifeEvents.overlapping(range)` (V1).
- **Journal tags:** new read-only `JournalRepository.tagDays(range): Promise<{ date: ISODate; tagIds: UUID[] }[]>`, one row per date with an entry (tags of all that day's entries merged, an entry without tags still giving an empty list). One SQL query over `journal_entries` joined to `entity_tags` (`entity_type = 'journal_entry'`, live rows only), grouped by date. Repository test with the Node driver.
- **Tag names:** `tags.list()` (V1).
- All queries go through TanStack Query, keyed by the range. The computation is memoised per `(data, range, rules)`.

## 4. UI

### 4.1 Tab and period (CORR-6)

- `Tab` gains `'connections'`, placed after `'overview'`.
- `periodFromParams` gets a per-tab default: with no `period` in the URL, Connections uses `{ kind: 'custom', from: today − 89, to: today }`. It doesn't write that into the URL, so other tabs still default to month.
- A period under 28 days shows the CORR-6 message and skips the computation.

### 4.2 Layout

```text
Analytics   [Overview] [Connections] [Habits] [Duties] [Goals]
[ Week | Month | Year | Custom | All time ]   Aug 10 – Nov 7, 2026
A connection means two things tend to happen together. It doesn't prove one causes the other.

Strongest connections
• On days you did Exercise, Mood averaged 7.4, compared with 6.3 on other days
  (42 vs 38 days).                                              Compare →
• The day after more than 2 cups of Coffee, Sleep averaged 6.5 h, compared
  with 7.2 h (31 vs 49 days) · further from your target.        Compare →

Compare
When [ Exercise ▾ ]   Look at [ Mood ▾ ]   Timing [ Same day ▾ ]
On days you did Exercise, Mood averaged 7.4, compared with 6.3 on other days.
  With      ███████████████  7.4 · 42 days
  Without   ████████████     6.3 · 38 days
Connection · a difference of 0.12 of the scale
```

- **Strongest connections** is a `<section>` with an `h2` and a list. Sentences come from `connectionSentence(comparison, names)` in `src/features/analytics/connectionText.ts`, using the `format.ts` helpers and the outcome's unit.
- **Compare** uses the shared `Select` (rounded, UI-1). *When* uses `<optgroup>`s: Habits, Events, Journal tags. *Look at* excludes the habit picked in *When*. Until both are picked, the result area says "Pick what to compare."
- **The bars** are two horizontal SVG bars with the same scale (0 to the larger average; ratings use the scale's min and max), each with its value and day count as text beside it (NFR-29). No chart library.
- **Verdict** words: "Connection", "No clear connection · a difference of 4%", "Not enough data · 9 and 31 days, 14 needed on each side".
- **URL:** `when=habit:<id>` / `when=event:<name>` / `when=tag:<id>`, `look=<habitId>`, `lag=<n>`. Unknown values (a deleted habit) fall back to the empty state.

## 5. Testing

- **`connections.test.ts`:**
  - each factor split: done, daily target met or missed, median (above vs at or below), the lopsided-median `null`, event names grouped across case and spacing, tags with unknown days;
  - yes/no factor with weekday schedules and rest days (unknown days left out);
  - outcomes per type;
  - lag 1 pairing across the range start (the extra day of entries) and a generic lag of 3 (CORR-3: works for any lag);
  - the 14-day minimum on each side, the 0.10 boundary, `closerToTarget` for both target ops;
  - `strongestConnections`: a habit never compared with itself, one per pair across lags and directions, archived habits left out, ties, the top-5 cut;
  - a custom `ConnectionRules` (different days, score and lags) changes results without other changes.
- **Repository:** `tagDays` merges a day's entries and keeps untagged entry days.
- **Components (jsdom + axe):** the tab after Overview; the 90-day default without a URL period; the short-period message; sentences per factor kind and lag; *Compare* choices in the URL, the self-pair excluded, the three verdicts; the bars' text.
- **Perf:** *Strongest connections* on the NFR-1 dataset, 90 days and *All time* (NFR-27).

## 6. Open questions

None at the moment. The 14-day minimum, the 0.10 threshold and the lags are fixed by CORR-3 and CORR-5 through `DEFAULT_CONNECTION_RULES`. A Settings page for them is the planned follow-up (requirements §2.2).
