# Life DB V2.0.1 — Requirements

> Builds on: [V1 requirements](../v1/requirements.md) · [V1.7 requirements](../v1.7/requirements.md) · [V2.0 requirements](../v2.0/requirements.md)
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

V2.0.1 is a **polish release**, after using 1.2.0 on Windows. It fixes styling that is inconsistent across the app, a set of small layout bugs, and three things that work but are awkward:

- **Search** is a separate page that only searches while you type. It becomes a search box at the top of the navigation, with a filter popover, and filters alone can list records with no text typed.
- **Analytics** lists every habit one under another, so reaching Goals takes a lot of scrolling. It gets tabs: Overview, Habits (with a category filter), Duties, Goals.
- **The navigation** lists its links in no particular order. They are grouped.

The bugs were found on Windows. They are treated as affecting macOS and Linux too, and fixed everywhere.

V2.0.1 adds no tables, migration or export change.

## 2. Scope

### 2.1 In scope

| Area | Requirements |
| --- | --- |
| Look and feel, across the app | UI-1..4 |
| Page fixes | UI-5..11 |
| Logging yesterday for a new habit | ENT-6 |
| Analytics tabs | ANL-8 |
| Search in the navigation | SRCH-6..11 |
| Navigation groups | NAV-9, NAV-10 |
| Updated earlier requirements | SRCH-1, SRCH-5, ENT-2, the search palette, NAV-4, NAV-8, TRND-4, DUTY-13, ANL-1, ANL-4, V1 design §7 (see §5) |

### 2.2 Out of scope

| Item | Status |
| --- | --- |
| Logging any earlier day before a habit's start date | Not now. Only yesterday (ENT-6) |
| Replacing native dropdown lists with custom ones | Not now (UI-1 explains) |
| Reordering or hiding navigation links | Later, to be decided |
| Saved searches | Later, to be decided |

## 3. Glossary

| Term | Meaning |
| --- | --- |
| **Title** | Text that names a page, section, card or dialog (`h1`–`h3` and their look-alikes) |
| **Label** | Text that names a field or a value: form labels, legends, table headers, stat names |
| **Search box** | The search field at the top of the navigation (SRCH-6) |
| **Filter popover** | The panel under the search box with type, date, category and tag filters (SRCH-8) |
| **Results popover** | The panel beside the navigation that lists results (SRCH-7) |
| **Browse** | Listing records by filters alone, with no text (SRCH-9) |

## 4. Functional requirements

### 4.1 Look and feel (UI)

**UI-1 Rounded dropdowns.** Every dropdown SHALL have the same rounded corners, border and height as text inputs on every platform: native `<select>`s and the app's own menus and popovers (⋯ menus, the tag autocomplete, the new popovers of SRCH-7 and SRCH-8).
- The list a native `<select>` opens is drawn by the operating system and can't be styled. It is left native: it is the platform's familiar control, and replacing it means rebuilding keyboard and screen-reader support.

**UI-2 One font per role.** The app SHALL use one style for **titles** and one for **labels**, everywhere:
- **Titles:** the display font, at a size per level (page, section, card or dialog).
- **Labels:** the body font, one size and weight for every form label, legend, table header and stat name.
- No two labels on screen may differ in font, size or weight.

**UI-3 One spacing scale.** The space SHALL be the same on every page between:
- a label and its field;
- one field and the next;
- the page title and the content below it;
- a section title and its content.

**UI-4 Focus without outlines.** The outline drawn around focused controls (the browser's ring offset from the control) SHALL be removed.
- **Text fields, selects and text areas** show focus with their border: it turns the focus color and thickens, with no change in size.
- **Buttons, links, checkboxes, segmented controls and chart frames** show keyboard focus with a ring that hugs the control's own border, with no gap. A mouse click shows no ring on them.
- Focus stays visible for keyboard users on every control (NFR-7, WCAG 2.4.7). Only its shape changes.

### 4.2 Page fixes (UI)

**UI-5 Checkbox labels as wide as their text.** A checkbox's clickable area SHALL be the box and its text, not the whole row. It shows first on *Set a target* in the habit form, and applies to every checkbox in the app.

**UI-6 Back links.** Every "← Habits"-style link SHALL be easy to find:
- the same component on every page (habits, goals, journal, events);
- in the same place, at the top left above the page title;
- the size of body text, with a hit area of at least 44 px high.

**UI-7 Period picker aligned.** The period switch (week, month, year, custom, all time) and the period navigator (‹ August 2026 ›) SHALL sit on one line with their centers aligned, at the same height. This applies wherever the picker appears (Analytics, the habit page). On narrow windows they may wrap onto two lines, each still aligned.

**UI-8 *Show as table* spacing.** The *Show as table* toggle under a chart SHALL have a clear gap above it, so it doesn't touch the chart. The gap is the same spacing step used between a section's parts (UI-3).

**UI-9 Month grid input fills its cell.** The input that opens when a monthly grid cell is clicked SHALL fill the cell's width and height. It has a minimum width so a value stays readable in narrow cells, and is never a fixed width.

**UI-10 Disabled means not clickable.** A disabled checkbox, and its text, SHALL show the default cursor, not a pointer. This shows first on read-only duty checklist items, and applies to every disabled control.

**UI-11 Settings tabs fit.** The Settings tab row SHALL never show a vertical scrollbar. On narrow windows it may scroll sideways if the tabs don't fit.

### 4.3 Habit entries (ENT)

**ENT-6 Yesterday for a new habit.** A habit that starts today SHALL be loggable for yesterday too, so that creating a habit doesn't lose the day before.
- Yesterday's daily view and monthly grid show the habit like any other active habit.
- Logging yesterday moves the habit's start date to yesterday. Clearing that entry leaves the start date where it moved.
- Only the logical yesterday (SET-4). Earlier days before the start date still can't be logged, as ENT-2 says.

### 4.4 Analytics (ANL)

**ANL-8 Tabs.** The Analytics page SHALL organise its content in four tabs, in this order:

| Tab | Content | Period picker |
| --- | --- | --- |
| **Overview** (default) | *What changed* (TRND-4) | Hidden: trends always look at today |
| **Habits** | The habit cards, filtered by a **category** dropdown | Shown |
| **Duties** | The duty stats (DUTY-13). Only when the Duties section would show today | Shown |
| **Goals** | The goal summary (ANL-4) | Hidden: goals have no period |

- **Category dropdown** (Habits tab): **All** (the default), then each category that has habits active in the period, in the categories' order (Settings), then **No category** when some habits have none. It lists only categories with something to show.
- **Kept in the URL:** the tab, the category and the period (`?tab=habits&category=health&period=month&from=…`), so going back restores them. Switching tabs keeps the period.
- **Keyboard:** tabs follow the ARIA tabs pattern, with ←/→ between tabs.

### 4.5 Search (SRCH)

**SRCH-6 Search box in the navigation.** Search SHALL move from its own page to a search box at the top of the navigation, under the app's name and the display name.
- `Ctrl/Cmd+K` focuses it. On narrow windows it opens the drawer first (V1.7).
- The *Search* link leaves the navigation, and the `/search` page is removed. Old links to `/search` open Today with the search box focused.

**SRCH-7 Results popover.** Results SHALL open in a popover **to the right of the navigation**, over the page, aligned with the top of the search box.
- It lists results grouped by type, with highlighted snippets (SRCH-2), and a count per group.
- **Opens** when there is text or an active filter. **Closes** on Escape, a click outside, clearing the text and filters, or choosing a result. Choosing a result opens it (SRCH-2).
- `↓` from the search box moves into the results, and ↑/↓ move between them. Enter opens one.
- On narrow windows there is no room beside the drawer. The results replace the drawer's links, under the search box, with a *Back to menu* button.

**SRCH-8 Filter popover.** A filter button inside the search box (a funnel icon) SHALL open a popover under it with the filters of SRCH-4: record types, date range, category and tag.
- The button shows how many filters are active ("Filters, 2 active").
- *Clear filters* resets them.
- Filters apply as they change. Closing the filter popover keeps them.

**SRCH-9 Browse without text.** WHEN at least one filter is set and the search box is empty THEN the results popover SHALL list every record that matches the filters, newest first, in the same groups. For example, the category *Health* alone lists Health's habits, goals, journal entries and events.
- Each group shows 20 records, with *Show more*.
- With no text and no filter, nothing is listed and the popover stays closed.

**SRCH-10 Text and filters together.** Typing narrows the browsed records to those that match the text, ranked as SRCH-3 says.

**SRCH-11 Search keeps its place.** Text and filters stay while the user moves between pages, until cleared. Reopening the results shows the same list.

### 4.6 Navigation (NAV)

**NAV-9 Groups.** The navigation's links SHALL be grouped, with a small heading for each group:

| Group | Links | Why together |
| --- | --- | --- |
| *(none)* | Search box (SRCH-6) | Under the app's name |
| **Days** | Today, Month, Duties | Where things get logged and checked, day by day |
| **Plan** | Habits, Goals | Defining what to track and aim for |
| **Write** | Journal, Events | Free-form records of what happened |
| **Review** | Analytics | Looking back over the data |
| *(bottom, pinned)* | Settings, Lock, Debug | App controls, at the foot of the navigation |

**NAV-10 Same groups everywhere.** The wide sidebar and the narrow drawer SHALL show the same groups in the same order. Group headings are announced as group labels for assistive technology.

## 5. Changes to earlier requirements

- **SRCH-1 Global search** becomes: *One search box at the top of the navigation (SRCH-6), reachable via `Ctrl/Cmd+K`, searches: …* (the list of record types is unchanged).
- **SRCH-5 Responsiveness** gains: *Changing a filter updates the results the same way, with or without text (SRCH-9).*
- **ENT-2 Log / edit / clear** gains: *…except yesterday for a habit that starts today (ENT-6).*
- **The search palette** (V1 design §6.7, opened by `Ctrl/Cmd+K`) is removed: `Ctrl/Cmd+K` focuses the navigation's search box instead.
- **V1.7 NAV-4 Drawer** contents become the grouped navigation of NAV-9, with the search box at the top.
- **V1.7 NAV-8 Keyboard:** `Ctrl/Cmd+K` no longer closes the drawer. On narrow windows it **opens** the drawer and focuses its search box (SRCH-6). `Ctrl/Cmd+Shift+L` (lock) still closes it first.
- **V1 design §7 Navigation** gains the groups of NAV-9: *Left sidebar on desktop, grouped (Days, Plan, Write, Review, with app controls at the bottom) and topped by the search box.*
- **V2.0 TRND-4 What changed** moves from "the top of Analytics, above the period picker" to the **Overview** tab, the default tab (ANL-8). It stays the first thing on the page.
- **V1.6 DUTY-13 Duty stats** and **V1 ANL-4 Goal summary** move from sections of the Analytics page to the **Duties** and **Goals** tabs (ANL-8). Their content and rules are unchanged.
- **V1 ANL-1 / V2.0 ANL-6:** the period picker shows only on the Habits and Duties tabs (ANL-8). Periods and their URL parameters are unchanged.

## 6. Non-functional requirements

All earlier NFRs still apply. In addition:

- **NFR-25 Browse speed.** With the NFR-1 dataset, browsing by one filter SHALL show its first results in under 300 ms (as SRCH results do, NFR-1).
- **NFR-26 One source for style.** Fonts, label and title sizes, spacing steps, radii and focus styles SHALL come from tokens in `tokens.css`. Component styles use the tokens, never their own values, so UI-2 and UI-3 stay true as pages are added.
