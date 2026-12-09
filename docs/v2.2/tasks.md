# Life DB V2.2 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V2.1's numbering and are ordered by dependency. Each one ends with a **✅ Done when** check.

## Release plan

V2.2 ships as **app version 1.2.3** through the updater. It has a data migration (schema version 5) and a new export format (3). Format 1 and 2 files still import.

| Phases | Contents |
| --- | --- |
| 39 | Progress history: table, seeding, recording, export format 3 |
| 40 | Pace engine |
| 41 | Goal page and Goals tab |
| 42 | Release |

---

## Phase 39 — Progress history

- [x] 39.1 Migration `0005_goal_progress.sql`: `goal_progress` table and index; `'goal_progress'` natural ID kind. `backfillGoalProgress` called from `boot.ts` after `migrate()`: one point per numeric or manual goal with an amount and no history, idempotent. Migration and backfill tests. [GOAL-8]
- [x] 39.2 `GoalProgressPoint` type; `GoalRepository` records points on `create` and `update` (logical date, one per day, no-op on same value, per mode), `progressHistory`, `progressHistoryFor`; `remove` soft-deletes points. Node-driver repository tests. [GOAL-8, GOAL-4, GOAL-7]
- [x] 39.3 Export format 3: `goalProgress` table spec and array, `upgradeFormat2To3`, the 1→2→3 chain in `importFile`. Round-trip, old-format and merge tests. [GOAL-8, EXP]

**✅ Done when:** editing a goal's current value on two days leaves two points, an export holds them, and a V1.6-era file still imports.

---

## Phase 40 — Pace engine

- [x] 40.1 `pace.ts`: `GoalPaceRules` and `DEFAULT_GOAL_PACE_RULES`; `goalStart`, `goalTargetAmount`, `amountSeries` (assumed start), `amountOn`. Unit tests. [PACE-2]
- [x] 40.2 `paceOf`: which goals, window, pace, estimated finish, verdicts and reasons. `overdueMilestones`. Unit tests, including custom rules. [PACE-1..5, NFR-31]

**✅ Done when:** every rule in design §3 has a passing unit test and the functions return plain data with no UI types.

---

## Phase 41 — Goal page and Goals tab

- [x] 41.1 `paceText.ts`: rate units, per-mode units, finish wording, behind reasons. Unit tests. [PACE-6]
- [x] 41.2 Goal page *Pace* section: the sentence and verdict, `ProgressChart` (dashed assumed part, target line, target-date marker, table view, keyboard readout), the chart alone for goals with history but no pace. [PACE-6, NFR-32]
- [x] 41.3 *Overdue* markers on milestones and the count next to the verdict. [PACE-5]
- [x] 41.4 Linked habits: 30-day measure, trend chip, *History →*, archived habits last without numbers. [PACE-7]
- [x] 41.5 Goals tab: Pace column (verdict, finish, overdue count) and the default order. [PACE-8, ANL-4]
- [x] 41.6 Component tests and axe. Perf test: goal page under 200 ms, Goals tab under 300 ms on the seeded dataset with 50 goals' history. [NFR-7, NFR-30, NFR-32]

**✅ Done when:** a numeric goal with a target date shows how fast it's moving, when it will finish and whether that's in time, with its progress chart and its linked habits' recent numbers, and the Goals tab lists Behind goals first.

---

## Phase 42 — V2.2 release

- [ ] 42.1 Version 1.2.3 and `RELEASE_NOTES.md` in the dev PR; the merge to `main` releases it (`docs/RELEASING.md`). The upgrade test covers a 1.2.2 database with goals. [DIST-2]

**✅ Done when:** 1.2.3 is published, and updating from 1.2.2 keeps every goal and gives each numeric or manual goal its first history point.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Progress history | GOAL-8 | 39 |
| Pace and verdict | PACE-1..4 | 40, 41 |
| Overdue milestones | PACE-5 | 40, 41 |
| Goal page | PACE-6, PACE-7 | 41 |
| Goals tab | PACE-8 | 41 |
| Changed earlier requirements | GOAL-4, GOAL-7, ANL-4, ANL-5, EXP | 39, 41 |
| Non-functional | NFR-30..32 (plus earlier NFRs) | 40, 41 |
