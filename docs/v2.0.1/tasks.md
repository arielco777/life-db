# Life DB V2.0.1 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V2.0's numbering. Each one ends with a **✅ Done when** check.

## Release plan

V2.0.1 ships as **app version 1.2.1** through the updater, a patch on 1.2.0. The later V2 versions move up by one: V2.1 → 1.2.2, V2.2 → 1.2.3, V2.3 → 1.2.4. It has no data migration and no export format change.

| Phases | Contents |
| --- | --- |
| 31 | Look and feel: tokens, fonts, spacing, focus, dropdowns |
| 32 | Page fixes and yesterday for new habits |
| 33 | Navigation groups and search in the navigation |
| 34 | Analytics tabs |
| 35 | Release |

---

## Phase 31 — Look and feel

- [ ] 31.1 Type, spacing, focus and menu-radius role tokens in `tokens.css`. `tokens.test.ts` rejects raw `font-family` and outline focus rules in `app.css`. [NFR-26]
- [ ] 31.2 Audit `app.css`: every title on a `--title-*` role, every label on `--label`, every title→content and label→field gap on the spacing roles. [UI-2, UI-3]
- [ ] 31.3 Focus: outlines removed; border focus on fields; a hugging ring on buttons, links, checkboxes, tabs, segmented controls and charts, on keyboard focus only. [UI-4, NFR-7]
- [ ] 31.4 Dropdowns: `appearance: none` selects with a themed chevron; rounded menus and popovers. [UI-1]

**✅ Done when:** on Windows, macOS and Linux, no label differs from another in font, size or weight, focus shows as a border or a hugging ring, and selects have rounded corners.

---

## Phase 32 — Page fixes

- [ ] 32.1 Checkbox labels as wide as their content, app-wide. [UI-5]
- [ ] 32.2 `BackLink` component on habit, goal, journal and event pages. [UI-6]
- [ ] 32.3 Period picker aligned on one line; *Show as table* gap. [UI-7, UI-8]
- [ ] 32.4 Month grid cell input fills its cell, with a minimum width. [UI-9]
- [ ] 32.5 Default cursor on disabled controls and their labels; Settings tabs without a vertical scrollbar. [UI-10, UI-11]
- [ ] 32.6 Yesterday for a habit that starts today: `isLoggableOn`, the daily view and monthly grid, the start date moved by logging yesterday in one transaction. Tests. [ENT-6, ENT-2]
- [ ] 32.7 Component tests and axe for the above. [NFR-7]

**✅ Done when:** every bug in the V2.0.1 list is gone on Windows, and a habit created today can be logged for yesterday.

---

## Phase 33 — Navigation and search

- [ ] 33.1 Grouped navigation (Days, Plan, Write, Review; Settings, Lock, Debug pinned at the bottom), the same in the sidebar and the drawer. [NAV-9, NAV-10]
- [ ] 33.2 Browse mode in `SearchRepository.search`: no text plus filters lists records per type, newest first, with paging; empty input returns nothing. Repository tests and a perf test. [SRCH-9, NFR-25]
- [ ] 33.3 `SearchProvider`, `SearchBox` with the funnel button and active-filter count, `FilterPopover`. [SRCH-6, SRCH-8, SRCH-11]
- [ ] 33.4 `ResultsPopover` beside the navigation (combobox keyboard, closing rules, *Show more*); on narrow windows, results in the drawer with *Back to menu*. [SRCH-7, SRCH-9, SRCH-10]
- [ ] 33.5 `Ctrl/Cmd+K` focuses the box (opening the drawer when narrow); the search page and palette removed; `/search` redirects. [SRCH-6, SRCH-1]
- [ ] 33.6 Component tests and axe. [NFR-7]

**✅ Done when:** choosing a category in the filters, with nothing typed, lists that category's records beside the navigation, and typing narrows them.

---

## Phase 34 — Analytics tabs

- [ ] 34.1 `<Tabs>` in `src/ui/` (ARIA tabs, roving tabindex, lazy panels). [ANL-8, NFR-7]
- [ ] 34.2 Analytics tabs Overview (What changed), Habits (category dropdown: All, categories with active habits, No category), Duties (when it has something to show), Goals; the period picker on Habits and Duties only; `?tab=` and `&category=` in the URL with fallbacks. Tests and axe. [ANL-8]

**✅ Done when:** Goals are one click away, and the Habits tab shows all habits or one category's.

---

## Phase 35 — V2.0.1 release

- [ ] 35.1 Version 1.2.1 and `RELEASE_NOTES.md` in the dev PR; the merge to `main` releases it (`docs/RELEASING.md`). [DIST-2]

**✅ Done when:** 1.2.1 is published.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Look and feel | UI-1..4 | 31 |
| Page fixes | UI-5..11 | 32 |
| Habit entries | ENT-6 (and ENT-2) | 32 |
| Navigation | NAV-9, NAV-10 | 33 |
| Search | SRCH-6..11 (and SRCH-1, SRCH-5) | 33 |
| Analytics | ANL-8 | 34 |
| Non-functional | NFR-25, NFR-26 (plus earlier NFRs) | 31, 33 |
