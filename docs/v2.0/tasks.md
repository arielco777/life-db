# Life DB V2.0 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V1.7's numbering and are ordered by dependency. Each one ends with a **✅ Done when** check.

## Release plan

V2.0 ships as **app version 1.2.0** through the updater (V2 is split into V2.0–V2.3, released as 1.2.0–1.2.3). It has no data migration and no export format change.

| Phases | Contents |
| --- | --- |
| 27 | Analytics engine: measure, long series, rolling average, trends, history |
| 28 | Analytics page: All time, rolling line, trends, What changed |
| 29 | Habit history on the habit page |
| 30 | Release |

---

## Phase 27 — Analytics engine

- [x] 27.1 `series.ts`: month buckets above 730 days, and `rollingAverage` with the half-window rule. Unit tests for the 62 and 730-day boundaries and gaps. [ANL-7, TRND-1]
- [x] 27.2 `measure.ts`: `measureOf` for each type, built on `computeStats`. Unit tests. [TRND-2, HIST-3]
- [x] 27.3 `trends.ts`: `trendOf` (windows, 10-day minimum, start-date rule, score per type, 0.10 threshold, `towardTarget`) and `whatChanged` (top 5 by score, archived excluded). Unit tests. [TRND-2, TRND-4, NFR-23]
- [x] 27.4 `history.ts`: `lifetime`, `yearSummaries` with partial-year notes, `monthMeasures`, `bestWorstMonths` (direction, neutral labels, 10-day minimum, ties to the most recent), `records` with dates. `streaks()` gains the longest run's indices. Unit tests. [HIST-2..5, NFR-23]

**✅ Done when:** every rule in design §2 has a passing unit test, and the functions return plain data with no UI types.

---

## Phase 28 — Analytics page

- [x] 28.1 *All time* period: `PeriodKind 'all'`, `period=all` in the URL, range from the earliest habit start date, no comparison ("—"), no ‹ › arrows. [ANL-6, ANL-1, ANL-2]
- [x] 28.2 `BarChart`: month labels, the rolling average line (broken at gaps), the line in the keyboard readout and table view. Cards pass the line except for daily yes/no charts. [ANL-7, TRND-1, ANL-3, NFR-24]
- [x] 28.3 Trend chip on each card, with words and arrow, "toward/away from your target" with a target, and the *History →* link. The entry query covers the last 120 days too. [TRND-2, TRND-3, HIST]
- [x] 28.4 *What changed* block above the period picker: up to 5 sentences with both numbers and the unit, names linking to history, the empty state. [TRND-4]
- [x] 28.5 Component tests and axe. Perf test: Analytics with *All time* under 500 ms, other periods under 300 ms, on the seeded dataset. [NFR-7, NFR-21, NFR-24]

**✅ Done when:** with the seeded dataset, *What changed* names the habits that changed most, every card shows its trend, and *All time* charts by month.

---

## Phase 29 — Habit history

- [x] 29.1 *Trend* and *History* sections on the habit page (`id="history"`): lifetime chart with the rolling line, year-by-year table with partial-year notes, best and worst months (or highest and lowest), records with dates, the "not enough history yet" state. Works for archived and ended habits. [HIST-1..5, TRND-3]
- [x] 29.2 Component tests and axe. Perf test: the history section under 200 ms for a 5-year habit. [NFR-22, NFR-24]

**✅ Done when:** a habit with years of data shows its whole life by month, a row per year, its best and worst months and its records, and the *History* link from Analytics lands on it.

---

## Phase 30 — V2.0 release

- [x] 30.1 Version 1.2.0 and `RELEASE_NOTES.md` in the dev PR; the merge to `main` releases it (`docs/RELEASING.md`). [DIST-2] *(Published 2026-12-08 as v1.2.0 by the automatic release workflow on the merge of #94.)*

**✅ Done when:** 1.2.0 is published.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Long periods | ANL-6, ANL-7 | 27, 28 |
| Habit history | HIST-1..5 | 27, 29 |
| Trends | TRND-1..4 | 27, 28, 29 |
| Changed earlier requirements | ANL-1, ANL-2, ANL-3 | 28 |
| Non-functional | NFR-21..24 (plus earlier NFRs) | 27, 28, 29 |
