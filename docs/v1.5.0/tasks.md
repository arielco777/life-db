# Life DB V1.5.0 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V1.4.2's numbering and are ordered by dependency. Each one ends with a **✅ Done when** check.

## Release plan

V1.5.0 ships as **app version 1.5.0** through the updater. It has a data migration (schema version 11, `0011_money_search.sql`) and, unless design §2.2 says otherwise, no export format change.

| Phases | Contents |
| --- | --- |
| 83 | Data: search index, settings |
| 84 | Search and the daily view |
| 85 | Timeline |
| 86 | Release |

Two tracks:
- **Track A:** 83, then 84 (search and the daily view).
- **Track B:** 85.1 (`moneyMoments`, pure) at once; 85.2 and 85.3 once 83.2 (settings) is on `dev`.
- **The lead:** 86.

---

## Phase 83 — Data

- [ ] 83.1 `0011_money_search.sql`: money rows in `search_index`, triggers including renames, backfill. Migration test 10 → 11. [MNY-23]
- [ ] 83.2 `day.show_money`, `money.large_from_cents` as optional portable settings; export and import tests. [MNY-29, TIME-11]

**✅ Done when:** a new transaction, a renamed category and a deleted account all show correctly in `search_index`.

---

## Phase 84 — Search and the daily view

- [ ] 84.1 `amountQuery`; the search repository's money types, amounts, filters and browse. Tests. [MNY-23, MNY-24, MNY-26]
- [ ] 84.2 Search UI: the three groups, rows, `hitPath`, the Money page opening a transaction, item or account from the URL; the filter popover's money types. Component tests. [MNY-25, MNY-26]
- [ ] 84.3 `MoneySection` in the daily view: totals, transactions folded after 5, due items with Record and Skip, Add with the date, the setting. Component tests and axe. [MNY-27, MNY-28, MNY-29]
- [ ] 84.4 Perf: NFR-61 and NFR-62 with 5 years of money. [NFR-61, NFR-62]

**✅ Done when:** searching "42.50" finds that transaction and opens its dialog, and the daily view shows a day's money and records a due item.

---

## Phase 85 — Timeline

- [ ] 85.1 `moneyMoments` (pure): large, budgets, paid off, net worth levels, recurring started, stopped and changed. Unit tests. [TIME-11..14]
- [ ] 85.2 Timeline UI: the four kinds, their text and links, the filters and URL; Settings → Money *Show on the timeline from*. Component tests and axe. [TIME-10, TIME-15, TIME-11]
- [ ] 85.3 `what_changed` facts include money moments. Tests. [AI what changed]
- [ ] 85.4 Perf: NFR-63. [NFR-63]

**✅ Done when:** the timeline shows a large purchase, a budget gone over, a paid-off loan, a net worth level and a rent change, each filterable.

---

## Phase 86 — V1.5.0 release

- [ ] 86.1 Version 1.5.0 and `RELEASE_NOTES.md`; an upgrade test from 1.4.2 (schema 10 → 11); manual checks in the test copy (DIST-7) listed in the PR; the merge to `main` releases it. [DIST-2, DIST-3]

**✅ Done when:** 1.5.0 is published.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Money in search | MNY-23..26 | 83, 84 |
| Money in the daily view | MNY-27..29 | 83, 84 |
| Money on the timeline | TIME-10..15 | 83, 85 |
| Changed earlier requirements | SRCH-1, SRCH-4, SRCH-9, DAY-1, TIME-8, AI what changed | 84, 85 |
| Non-functional | NFR-61..63 | 84, 85 |
