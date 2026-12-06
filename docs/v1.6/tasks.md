# Life DB V1.6 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V1.5's numbering and are ordered by dependency. Each one ends with a **✅ Done when** check.

## Release plan

V1.6 ships as **app version 1.1.6** through the updater (spec versions that add to V1 keep the app on 1.1.x), with one migration (schema version 4) and export format 2.

| Phases | Contents |
| --- | --- |
| 20 | Duties core: schema, rules, repository |
| 21 | Duties page |
| 22 | Daily view, navigation badge, analytics |
| 23 | Export and import |
| 24 | Release |

---

## Phase 20 — Duties core

- [x] 20.1 Migration `0004_duties.sql`: `duties` and `duty_checks` with their checks and indexes (design §2.1). `Duty` and `DutyCheck` types and Zod schemas; `'duty_check'` added to `NaturalIdKind`. [DUTY-1, DUTY-10]
- [x] 20.2 `src/domain/services/duties.ts`: `occurrenceShown`, `isOpen`, `isLate`, `countsFor`, `occurrenceStatus`, missed last week, duties left (today plus open yesterday), `dutyStats`. Unit tests for every case in design §6. [DUTY-6..10, DUTY-13]
- [x] 20.3 `DutyRepository` in `src/data/sqlite/repositories/duties.ts`: `list`, `saveDay` (insert, update, remove with checks, empty deletes the day, 50-duty limit, `counts_from` from the logical today), `moveDay` (sets the new weekday and `counts_from`, appends to an existing day), `deleteDay`, `checks`, `setCheck` (refuses closed and early dates, revives a soft-deleted check). Added to `createRepositories`. Repository tests on the Node driver. [DUTY-1, DUTY-3, DUTY-4, DUTY-7]
- [x] 20.4 `useToday()` re-renders at the next day-start hour and on window focus. Test with a fake clock. [DUTY-6, DUTY-12, NFR-11]

**✅ Done when:** the rules and repository tests pass, and a V1.5 database migrates to schema 4 with its data unchanged.

---

## Phase 21 — Duties page

- [x] 21.1 Route `/duties`, *Duties* in the navigation, empty state with *New duties*. [DUTY-2]
- [x] 21.2 Duty card: day part (weekday, Today / Yesterday · late / next date, `done / total`), checklist of native checkboxes, late tag, missed-last-week marker, read-only next occurrence, ⋯ menu. Optimistic `setCheck` shared with the rest of the app through one set of query keys. [DUTY-5..8, NFR-17]
- [x] 21.3 Card grid: one column, two columns at 720 px, one row at 1280 px with the card switching to day-above-checklist; cards in week-start order; long text wraps. [DUTY-5, NFR-18]
- [x] 21.4 Editor dialog for *New duties* and *Edit*: weekday select (an existing weekday loads that day with the DUTY-1 note), one field per duty, Enter adds a row, multi-line paste splits into rows, × removes. Changing the weekday while editing moves the day, confirming first when the new weekday has duties. Save confirms removals by name. [DUTY-1, DUTY-3, DUTY-4]
- [x] 21.5 *Delete* from the ⋯ menu with `ConfirmDialog` and the DUTY-4 wording. [DUTY-4]
- [x] 21.6 Component tests and axe for the page, card states, editor and delete. Manual check at 360, 720 and 1280 px with 1, 3 and 7 cards. [DUTY-1..8, NFR-7, NFR-18]

**✅ Done when:** the user can create, edit and delete duty days, check today's and yesterday's duties, and the three layouts look right at each width.

---

## Phase 22 — Daily view, navigation badge, analytics

- [x] 22.1 *Duties* section in the daily view after life events: the date's checklist, "N of M left today", yesterday's open duties checkable as late, read-only past and future, link to the Duties page. Joins the DAY-3 focus order. [DUTY-11, DAY-1]
- [x] 22.2 Navigation badge with the count of duties left today and in yesterday's open occurrence, labelled for assistive technology. [DUTY-12]
- [x] 22.3 Analytics *Duties* section: on time, late and missed for the period, per weekday, with the previous period. Hidden when there are no duties and no history in the period. [DUTY-13, ANL-2, ANL-5]
- [x] 22.4 Component tests and axe for the section, badge and analytics. Perf check: page and analytics under 200 ms with 7 × 20 duties and 5 years of checks. [DUTY-11..13, NFR-17]

**✅ Done when:** opening the app on a duty day shows what's left on Today and in the navigation; checking it anywhere updates every place at once; analytics count on time, late and missed correctly.

---

## Phase 23 — Export and import

- [x] 23.1 Export format 2: `duties` and `dutyChecks` in the `ExportFile` schema and `exportAll`, tombstones with their reference columns, `schemaVersion` 4. [DUTY-14, EXP-1]
- [x] 23.2 `upgradeFormat1To2` adds empty arrays, so V1.5 exports still import. [DUTY-14, IMP-2]
- [x] 23.3 Import: duty check natural-ID and reference validation; replace deletes and inserts duties in order with tombstone placeholders; merge upserts with "newer wins"; the preview lists both kinds. [DUTY-14, IMP-2..4, IMP-6]
- [x] 23.4 Tests: the NFR-14 round trip with duties, a format-1 file imports, merge rules for duties and checks. [DUTY-14, NFR-14]

**✅ Done when:** an export with duties, imported with replace on a fresh install, shows the same cards and history, and a V1.5 export still imports.

---

## Phase 24 — V1.6 release

- [x] 24.1 Upgrade test: a V1.5 database migrates to schema 4 and reads unchanged (extend `tests/upgrade.test.ts`). [NFR-3, DIST-3]
- [x] 24.2 Manual check on Windows, macOS and Linux: the three layouts, a late check across the day-start hour, export and import with duties. [DUTY-5, DUTY-7, DUTY-14]
- [x] 24.3 Version 1.1.6 and `RELEASE_NOTES.md` in the dev PR; the merge to `main` releases it (`docs/RELEASING.md`). [DIST-2] *(Published 2026-12-06 as v1.1.6 by the automatic release workflow on the merge of #77. All 11 platform entries in `latest.json` are signed.)*

**✅ Done when:** 1.1.6 is published, and updating from 1.1.5 keeps all data.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Duties | DUTY-1..10 | 20, 21 |
| Daily view and navigation | DUTY-11, DUTY-12 | 22 |
| Analytics | DUTY-13 | 22 |
| Export and import | DUTY-14 | 23 |
| Changed earlier requirements | DAY-1, EXP-1, IMP-3 | 22, 23 |
| Non-functional | NFR-17, NFR-18 (plus earlier NFRs) | 21, 22 |
