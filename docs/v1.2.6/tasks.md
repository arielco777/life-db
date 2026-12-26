# Life DB V1.2.6 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V1.2.5's numbering and are ordered by dependency. Each one ends with a **✅ Done when** check.

## Release plan

V1.2.6 ships as **app version 1.2.6** through the updater. It has no data migration and no export format change. It completes Advanced Analytics.

| Phases | Contents |
| --- | --- |
| 50 | Timeline engine |
| 51 | Timeline page |
| 52 | Release |

---

## Phase 50 — Timeline engine

- [x] 50.1 `timeline.ts`: `TimelineItem` types; events, goals and milestones, habits; ordering within a day and month items at the end of their month; nothing after today. Unit tests. [TIME-2..5, NFR-36]
- [x] 50.2 Records from `history.ts`: longest streak dated at its end, best or highest day by direction, best or highest month. Unit tests. [TIME-6]
- [x] 50.3 `monthChanges` and the top 3 per month: 3-month baseline, 10-day minimum, 0.10 threshold, current month excluded, `towardTarget`, ties by habit order, archived habits included. Unit tests. [TIME-7, NFR-36]

**✅ Done when:** every rule in design §2 has a passing unit test, and `timelineItems` returns plain data with no UI types.

---

## Phase 51 — Timeline page

- [x] 51.1 `/timeline` route and the Review group's Timeline link, in the sidebar and the drawer. [TIME-1, NAV-9]
- [x] 51.2 `useTimeline`: habits (archived included), goals with milestones, events, categories, entries for all lifetimes (the *All time* range); memoised, chunked computation with a loading state. [TIME-9, NFR-35]
- [x] 51.3 `timelineText.ts`: a sentence per item type, with units and "toward / away from your target". Unit tests. [TIME-3..7]
- [x] 51.4 The page: year and month headings, item lists with kind words and links, the empty state, the first two years then *Show earlier years* and loading on scroll. [TIME-2, TIME-9, NFR-37]
- [x] 51.5 Filters: kinds and category, kept in the URL, "Nothing matches these filters.". [TIME-8]
- [x] 51.6 Component tests and axe. Perf test: first two years under 500 ms, an older year under 200 ms, a filter change under 100 ms. [NFR-7, NFR-35, NFR-37]

**✅ Done when:** with the seeded dataset, the Timeline shows events, goals, milestones, habits, records and big changes by year and month, filters by kind and category, and loads older years as you scroll.

---

## Phase 52 — V1.2.6 release

- [x] 52.1 Version 1.2.6 and `RELEASE_NOTES.md` in the dev PR; the merge to `main` releases it (`docs/RELEASING.md`). [DIST-2] *(Published 2026-12-25 as v1.2.6 by the automatic release workflow on the merge of #142.)*

**✅ Done when:** 1.2.6 is published.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Timeline page | TIME-1, TIME-2 | 50, 51 |
| Items | TIME-3..7 | 50, 51 |
| Filters and loading | TIME-8, TIME-9 | 51 |
| Changed earlier requirements | NAV-9 | 51 |
| Non-functional | NFR-35..37 (plus earlier NFRs) | 50, 51 |
