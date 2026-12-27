# Life DB V1.3.1 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V1.3.0's numbering and are ordered by dependency. Each one ends with a **✅ Done when** check.

## Release plan

V1.3.1 ships as **app version 1.3.1** through the updater. It has a data migration (schema version 7, `0007_budgets.sql`) and export format 5. V1.3.2 (savings, debt, net worth) follows.

| Phases | Contents |
| --- | --- |
| 60 | Budget data and rules |
| 61 | Budgets UI |
| 62 | Release |

---

## Phase 60 — Budget data and rules

- [x] 60.1 `0007_budgets.sql`, `NaturalIdKind` `'budget'` and `'budget_month'`, types and zod schemas. Migration test 6 → 7. [BUD-1..4, DIST-3]
- [x] 60.2 `BudgetRepository`: `list`, `months`, `set` (upsert, revive), `remove`, `spent`; category delete removes its budget. Repository tests. [BUD-1..5, MNY-10]
- [x] 60.3 `budgets.ts`: `amountFor`, `budgetMonths`, `status`, `committed`, `overBudgets`. Unit tests for every rule. [BUD-3..7, NFR-43]
- [x] 60.4 Export format 5, `upgradeFormat4To5`, merge with natural IDs and combined categories. Tests. [BUD-13, EXP-1, IMP-2]

**✅ Done when:** budgets can be set, changed and removed by month in a test database, and every rule in design §3 has a passing unit test.

---

## Phase 61 — Budgets UI

- [x] 61.1 Budgets tab after Recurring: month picker in the URL, committed line, total and category rows with bars and statuses, carry-over text, over-total hint, Not budgeted, empty state. [BUD-2, BUD-7, BUD-8, MNY-1]
- [x] 61.2 Budget dialog: for, amount, carry over, this month or next month, remove, past months read-only. [BUD-3, BUD-4, BUD-10]
- [x] 61.3 Overview Budgets section. [BUD-9]
- [x] 61.4 Over-budget toast on transaction save, edit, delete and record. [BUD-11]
- [x] 61.5 `useMoneyBadge`: Money and menu badges with budgets over, labels with non-zero parts only. [BUD-12, NAV-7]
- [x] 61.6 Component tests and axe; perf tests on the dataset with 40 budgets (added to `tests/fixtures/seed.ts`). [NFR-42, NFR-44]

**✅ Done when:** in the running app you can set a total and category budgets, see what's left after recurring, watch a budget carry over into the next month, get a toast when an expense goes over, and see the badge count it.

---

## Phase 62 — V1.3.1 release

- [x] 62.1 Version 1.3.1 and `RELEASE_NOTES.md` in the dev PR; an upgrade test from 1.3.0 (schema 6 → 7, data kept); the merge to `main` releases it (`docs/RELEASING.md`). [DIST-2, DIST-3] *(Published 2026-12-27 as v1.3.1 by the automatic release workflow on the merge of #167; the macOS build was retried after GitHub had no runner for it.)*

**✅ Done when:** 1.3.1 is published.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Budgets and amounts | BUD-1..4 | 60, 61 |
| Spending against a budget | BUD-5..7 | 60, 61 |
| Budgets tab and Overview | BUD-8..10 | 61 |
| Warnings | BUD-11, BUD-12 | 61 |
| Export and import | BUD-13 | 60 |
| Changed earlier requirements | MNY-1, MNY-10, NAV-7, EXP-1, IMP-2 | 60, 61 |
| Non-functional | NFR-42..44 (plus earlier NFRs) | 60, 61 |
