# Life DB V2.0.1 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V1 design](../v1/design.md) §6.7 (search) and §7 (UI system), [V1.7 design](../v1.7/design.md) (drawer), [V2.0 design](../v2.0/design.md) (Analytics).

## 1. Overview

Mostly CSS and components, with one data change: search gains a *browse* mode (SRCH-9).

```text
src/ui/tokens.css      type roles, spacing roles, focus tokens        (UI-2, UI-3, UI-4, NFR-26)
src/ui/app.css         rules rewritten onto the tokens; page fixes    (UI-1, UI-5..11)
src/app/               grouped NavContents, NavSearch                 (NAV-9, NAV-10, SRCH-6)
src/features/search/   SearchBox, FilterPopover, ResultsPopover       (SRCH-6..11)
src/data/sqlite/repositories/search.ts   browse without a MATCH      (SRCH-9)
src/features/analytics/AnalyticsPage.tsx  tabs                       (ANL-8)
src/domain/repositories.ts + entries     ENT-6 start-date move
```

No migration, export or Rust change.

## 2. Tokens (`tokens.css`, NFR-26)

New tokens name **roles**, not raw values. Components use only these:

```css
/* Type roles (UI-2) */
--title-1: 600 28px/1.2 var(--font-display);   /* page title */
--title-2: 600 20px/1.25 var(--font-display);  /* section title */
--title-3: 600 16px/1.3 var(--font-display);   /* card / dialog title */
--label:   600 13px/1.4 var(--font-body);      /* every label, legend, th, stat name */
--meta:    400 13px/1.4 var(--font-body);      /* small muted text */

/* Spacing roles (UI-3) */
--gap-label: var(--space-1);    /* label → field */
--gap-field: var(--space-4);    /* field → field */
--gap-title: var(--space-6);    /* page title → content */
--gap-section: var(--space-3);  /* section title → content; parts of a section */

/* Focus (UI-4) */
--focus-border: var(--focus);
--focus-ring: 0 0 0 2px var(--focus);
--radius-menu: var(--radius);
```

**Audit.** Every `font-family`, `font:` and `font-size` in `app.css` maps to one role or is deleted. The known offenders:

- labels in the display font (`.month-grid` habit headers, `.journal-title` used as a label);
- `.field > label` vs `.field > legend` with different gaps (the legend rule in `app.css` adds its own margin);
- stat names in `.stats-table` vs form labels.

Margins between title and content, and label and field, are rewritten onto the spacing roles. A `tokens.test.ts` check (it already checks color contrast) fails if `app.css` declares a `font-family` other than through a role.

## 3. Look and feel

**Focus (UI-4).**
```css
:focus-visible { outline: none; }
:is(input, select, textarea):focus {
  border-color: var(--focus-border);
  box-shadow: inset 0 0 0 1px var(--focus-border);   /* thicker border, same size */
}
:is(button, a, summary, [role='tab'], .chart-frame, .segmented label):focus-visible,
input[type='checkbox']:focus-visible,
input[type='radio']:focus-visible { box-shadow: var(--focus-ring); }
```
- The per-component `outline: 2px solid var(--focus)` rules (swatches, tag input, month grid cells, chart frame, segmented control, type options) switch to `box-shadow: var(--focus-ring)`, or to the inset form for cells.
- `:focus-visible` is what keyboards trigger, so mouse clicks on buttons show nothing.
- axe and the keyboard tests check focus is still visible.

**Dropdowns (UI-1).**
- `select { appearance: none; }` with a chevron drawn as a background SVG (in `currentColor` through a mask, so it follows the theme), plus `padding-inline-end` for it.
- Windows' WebView2 then draws the closed select with the app's border and radius, like WebKitGTK and WebKit already do.
- The app's menus and popovers use `border-radius: var(--radius-menu)` and `overflow: hidden`, so their first and last items don't square off the corners.

## 4. Page fixes

| Req | Where | Fix |
| --- | --- | --- |
| UI-5 | every `label` wrapping a checkbox (`.check`, habit form *Set a target*, Settings, export options) | `display: inline-flex; width: max-content; max-width: 100%` on the label, so the click area is the box and its text |
| UI-6 | `HabitPages`, `GoalPages`, `JournalPages`, `EventPages` | one `<BackLink to label>` in `src/ui/`: body-size text, `min-height: 44px`, `display: inline-flex; align-items: center`, above the `h1`. Replaces the ad-hoc links |
| UI-7 | `.period-picker` | `display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-3)`. The segmented control and the navigator both at `height: var(--control-h)`. The navigator's label gets `line-height: var(--control-h)` so text and arrows share a center |
| UI-8 | `BarChart` `<details>` | `margin-top: var(--gap-section)` on the `summary`'s container |
| UI-9 | month grid cell editor | `position: absolute; inset: 0; width: 100%; min-width: 4ch; height: 100%`, with the cell `position: relative`. No fixed width |
| UI-10 | global | `:disabled, :disabled + span, label:has(:disabled) { cursor: default; }`. Covers duty checklists and any disabled checkbox |
| UI-11 | `.tabs` in Settings | `overflow-x: auto; overflow-y: hidden`. The active indicator moves inside the tab (`box-shadow: inset 0 -2px …`) instead of overhanging it, which is what made the row taller than its box |

## 5. Yesterday for a new habit (ENT-6)

- **Which habits a date shows:** `habits.activeOn(range)` (daily view) and the monthly grid's "active in month" check gain one rule: a habit whose `startDate` is the logical today is also active on yesterday. It's a pure helper, `isLoggableOn(habit, date, today)`, in `schedule.ts`, used by both and by `entries.set`'s validation.
- **Moving the start date:** `entries.set(habitId, date, …)` with `date = startDate − 1 = yesterday` runs one transaction: upsert the entry, then `UPDATE habits SET start_date = ?, updated_at = ?`. The habit query is invalidated with the entry, so the habit page shows the new start date.
- **Clearing** leaves the start date alone.

## 6. Analytics tabs (ANL-8)

```text
Analytics
[ Overview ][ Habits ][ Duties ][ Goals ]
─────────────────────────────────────────────────────────────────
Habits tab:
[ Week | Month | Year | Custom | All time ]   ‹ August 2026 ›
Category [ All ▾ ]
Sleep card · Exercise card · Reading card · …
```

- **Tabs are fixed:** `overview`, `habits`, `duties`, `goals`. *Duties* is left out when the duty stats section wouldn't render (no duties and no history), as DUTY-13 says.
- **Period picker** renders inside the Habits and Duties panels only, above their content. Overview (trends) and Goals (no period) don't use it.
- **Category dropdown** (Habits): options from `useActiveHabits(period)` grouped by `categoryId`: `All`, the categories with active habits in Settings order, `No category` when needed. Filtering is in memory over the already-loaded cards.
- **URL:** `?tab=` and, on Habits, `&category=<id | none>` (absent means All), alongside the period params. An unknown tab falls back to Overview. A category with nothing in the current period falls back to All, so changing the period never shows an empty list by accident.
- **Data:** the entries query runs only when Habits or Duties is open. Overview runs its own 120-day trend query, as now. Switching category computes nothing new.
- **Component:** a `<Tabs>` in `src/ui/`, with `role="tablist"`, roving `tabindex`, ←/→ and Home/End. The panels render lazily: only the selected one is mounted.
- **Tab names** wrap onto a scrollable row on narrow windows (same rule as UI-11).

## 7. Search (SRCH-6..11)

### 7.1 Components

```text
Life DB
(name)
┌──────────────────────┬───┐   ┌ Results ───────────────────────┐
│ ⌕ Search…            │ ⧩²│   │ Journal · 12                    │
└──────────────────────┴───┘   │   Aug 14  Swam in the <sea>…    │
┌ Filters ─────────────────┐   │ Habits · 2                      │
│ Types  ☑ Journal ☑ Habits│   │   Sleep                         │
│ Dates  [from] – [to]     │   │ …                    Show more  │
│ Category [Health ▾]      │   └─────────────────────────────────┘
│ Tag      [#travel ▾]     │      ↑ beside the navigation, over the page
│ Clear filters            │
└──────────────────────────┘
DAYS
◉ Today …
```

- **`SearchBox`** (`src/features/search/`): the input and the funnel button. The button's accessible name is "Filters" or "Filters, 2 active".
- **`FilterPopover`:** opens under the box and closes on Escape, a click outside or the funnel button. It reuses the existing filter controls from the search page.
- **`ResultsPopover`:** `position: fixed`, `left: var(--nav-width)`, top aligned with the search box, `width: min(440px, 100vw − nav)`, `max-height: 70vh`, scrolling inside. It reuses `SearchResults.tsx` (groups, snippets, highlighting).
- **State** lives in a `SearchProvider` at `Shell` level: text, filters and the open flags. It survives page changes (SRCH-11) and is not in the URL.
- **Keyboard** (SRCH-7): the box is a combobox (`role="combobox"`, `aria-controls` the results listbox, `aria-activedescendant` for ↑/↓). Escape closes the results first, then clears the text.
- **Narrow windows:** with the drawer open and results to show, `NavContents` renders the results in place of the link groups, with *Back to menu* (which only hides the results and keeps the search).
- **`Ctrl/Cmd+K`:** focuses the box, opening the drawer first on narrow windows. The palette (`SearchPalette.tsx`) and `SearchPage.tsx` are deleted. The `/search` route redirects to `/day` and focuses the box.

### 7.2 Browse (SRCH-9)

`SearchRepository.search(query, filters, limit)` keeps its signature:

- **Text given:** as today (FTS5 MATCH, then filters joined back).
- **No text, at least one filter:** no MATCH. One query per record type in `filters.types` (all types when none), each a plain `SELECT` on its own table with the same filter joins, `WHERE deleted_at IS NULL`, `ORDER BY <date> DESC LIMIT ? OFFSET ?`. No snippet: the result shows the record's first line, as the record lists do.
  - The date column per type: journal entries `entry_date`; events `start_date`; habits and goals `start_date`, falling back to `created_at`.
  - Tags have no date and no category, so they are included only when no date or category filter is set.
- **Nothing given:** returns empty without a query.
- **Paging:** `search` gains an optional `offset` per type for *Show more*. 20 per group.
- **Speed (NFR-25):** each per-type query uses the existing indexes on date and category. The test seeds the NFR-1 dataset and browses by category and by a one-year range.

## 8. Navigation groups (NAV-9, NAV-10)

```ts
const NAV_GROUPS = [
  { label: 'Days',   items: ['/day', '/month', '/duties'] },
  { label: 'Plan',   items: ['/habits', '/goals'] },
  { label: 'Write',  items: ['/journal', '/events'] },
  { label: 'Review', items: ['/analytics'] },
];
// pinned at the bottom: Settings, Lock, Debug
```

- Each group is a `<div role="group" aria-labelledby>` with a small heading in the `--label` style, muted and uppercase.
- The bottom group sits at `margin-top: auto`, so it stays at the foot of the sidebar and of the drawer.
- The `Search` entry leaves `NAV`.

## 9. Testing

- **Tokens:** `tokens.test.ts` fails on a raw `font-family` or `outline: 2px` in `app.css`.
- **Components (jsdom + axe):**
  - focus visible on each control type, by keyboard;
  - `BackLink`;
  - checkbox label width (a click on the row's empty space doesn't toggle);
  - `<Tabs>` keyboard and URL;
  - the search box, filter popover and results popover (open, close, ↓ into results, Escape order);
  - browse with a filter and no text;
  - the narrow drawer showing results;
  - the grouped navigation.
- **Repository:** browse by each filter alone and together; tags left out with a date or category; paging; empty input returns nothing.
- **ENT-6:** a habit started today shows on yesterday's daily view; logging it moves the start date; two days back is still refused.
- **Manual (Windows, macOS, Linux):**
  - select corners;
  - focus borders;
  - the period picker and month grid input at a few widths;
  - Settings tabs without a vertical scrollbar;
  - the results popover beside the sidebar.

## 10. Open questions

None. The group names and the Analytics tabs were settled in review.
