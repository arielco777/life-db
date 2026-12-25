# Life DB V1.2.4 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V2.2's numbering. Each one ends with a **✅ Done when** check.

## Release plan

V1.2.4 ships as **app version 1.2.4** through the updater, a patch on 1.2.3. The life timeline (V2.3) moves to 1.2.5 and is named V1.2.5 (later 1.2.6, see V1.2.5). It has no data migration and no export format change.

| Phases | Contents |
| --- | --- |
| 43 | Perf test first: the many-goals dataset and the failing budgets |
| 44 | Goals section: order, show more, memoised rows |
| 45 | Release |

---

## Phase 43 — Put the case under test

- [x] 43.1 `seedLargeDataset` option `manyLinkedGoals`: that many extra active goals, each linked to 2 habits, deterministic, independent of `goalsWithHistory`. [NFR-33]
- [x] 43.2 Daily-view perf test on the NFR-1 dataset with `manyLinkedGoals: 50`: day switch and save shown, collapsed and expanded, against NFR-1's budgets. It is expected to fail until Phase 44; mark it `it.fails` (or skip with a link to this task) in the PR that adds it, and flip it in Phase 44. [NFR-33, NFR-1]

**✅ Done when:** the suite reproduces the slow save with many linked goals.

---

## Phase 44 — Goals section

- [x] 44.1 `dayGoals.ts`: filter and order (month goals, priority, sort order). Unit tests. [DAY-6]
- [x] 44.2 `DayGoals`: list memoised without `valuesByHabit`; first 5 then "Show N more goals" / "Show fewer goals" with `aria-expanded`; the rest unmounted; "(5 of N)" in the title; expansion kept for the session. [DAY-6, DAY-1]
- [x] 44.3 `DayGoalRow` memoised with per-row values compared by element, so a save re-renders only rows linking the saved habit. [DAY-7]
- [x] 44.4 Component tests and axe, including the render-count test for DAY-7. The Phase 43 perf test passes, collapsed and expanded. [DAY-6, DAY-7, NFR-33]

**✅ Done when:** with 50 extra linked goals, the day switch is under 150 ms and a save shows in under 50 ms (with CI slack), and saving one habit re-renders only the goal rows that link it.

---

## Phase 45 — V1.2.4 release

- [x] 45.1 Version 1.2.4 and `RELEASE_NOTES.md` in the dev PR; the merge to `main` releases it (`docs/RELEASING.md`). [DIST-2] *(Published 2026-12-24 as v1.2.4 by the automatic release workflow on the merge of #129.)*

**✅ Done when:** 1.2.4 is published.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Goals section | DAY-6 | 44 |
| Render scope | DAY-7 | 44 |
| Changed earlier requirements | DAY-1 | 44 |
| Non-functional | NFR-33 (plus NFR-1) | 43, 44 |
