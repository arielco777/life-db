# Life DB V1.6 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V1 design](../v1/design.md) and [V1.5 design](../v1.5/design.md). References like "V1 §4.1" point there.

## 1. Overview

Duties are a new feature module, built on the same layers as every other one:

```text
/duties page          Daily view section      Nav badge       Analytics section
  src/features/duties/ (UI, hooks)  ── src/domain/services/duties.ts (pure rules)
        │
  DutyRepository (domain interface)
  src/data/sqlite/repositories/duties.ts
        │
  SqlDriver ── migration 0004_duties.sql (schema version 4)
```

- **One migration.** Two new tables. No existing table changes.
- **The rules live in one pure module.** Which occurrence a card shows, whether a date can be checked, on time or late, what counts and what was missed are all functions of `(duties, checks, today)`. They are unit-tested without a database, and the page, the daily view, the badge and analytics all use the same functions.
- **No new Rust.** Duties are ordinary rows behind the existing `db_*` commands.

## 2. Data model

### 2.1 Schema (migration `0004_duties.sql`)

```sql
CREATE TABLE duties (
  id          TEXT PRIMARY KEY,                -- UUID v7, newId()
  weekday     TEXT NOT NULL CHECK (weekday IN ('mon','tue','wed','thu','fri','sat','sun')),
  title       TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  counts_from TEXT NOT NULL,                   -- logical date it was created or last moved (DUTY-9)
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX ix_duties_weekday ON duties(weekday, sort_order) WHERE deleted_at IS NULL;

CREATE TABLE duty_checks (
  id          TEXT PRIMARY KEY,                -- naturalId('duty_check', duty_id, date)
  duty_id     TEXT NOT NULL REFERENCES duties(id),
  date        TEXT NOT NULL,                   -- the occurrence
  checked_on  TEXT NOT NULL,                   -- logical date of the check: date (on time) or date + 1 (late)
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE UNIQUE INDEX ux_duty_checks ON duty_checks(duty_id, date);
CREATE INDEX ix_duty_checks_date ON duty_checks(date, duty_id);
```

- **No `duty_days` table.** A duty day is "the weekday's live duties". This makes DUTY-1 hold by construction: there is nothing to duplicate, and two devices that both add Saturday duties merge into one card once sync exists.
- **`counts_from`** is the logical date (SET-4) the duty was created, reset to the logical today when its day is moved (DUTY-3). It is stored rather than derived from `created_at` because a move resets it, and because the user may later change their day-start hour. One column covers both cases: counting (DUTY-9), the missed marker (DUTY-8) and analytics all ignore dates before it, so a moved duty starts fresh. Its old checks stay in the table (and in exports) but no longer count, because their dates fall on the old weekday.
- **Checks use a natural ID** (V1 §4.1), like habit entries. Uncheck soft-deletes the row and checking again revives it (`ON CONFLICT(id) DO UPDATE SET deleted_at = NULL, checked_on = ?, updated_at = ?`).
- **Delete is soft underneath** (decided with the product owner). The user sees a permanent delete with no archive (DUTY-4), but the row keeps `deleted_at` so a merge import (and later sync) can carry the deletion. Deleting a duty soft-deletes its checks in the same transaction, like HAB-9. Soft-deleted duties are never read and can't be restored from the UI.
- **No search triggers.** Duties are not in search for V1.6.

### 2.2 Domain types (`src/domain/types.ts`)

```ts
export interface Duty {
  id: UUID;
  weekday: Weekday;
  title: string;
  sortOrder: number;
  countsFrom: ISODate;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface DutyCheck {
  dutyId: UUID;
  date: ISODate;
  checkedOn: ISODate;
}
```

Zod schemas in `schemas.ts`: title trimmed, 1–200 characters; at most 50 duties per weekday (checked in the repository, which sees the whole day).

### 2.3 Repository (`src/domain/repositories.ts`)

```ts
interface DutyRepository {
  /** Live duties, ordered by weekday then sortOrder. */
  list(): Promise<Duty[]>;
  /**
   * Replaces a weekday's list in one transaction: items with an id are updated (title, order),
   * items without one are inserted, live duties not in the list are soft-deleted with their checks.
   * An empty list deletes the day.
   */
  saveDay(weekday: Weekday, items: { id?: UUID; title: string }[], today: ISODate): Promise<Duty[]>;
  /**
   * Moves a day to another weekday in one transaction: sets weekday and countsFrom = today,
   * appending after the target day's duties when it has some (DUTY-3).
   */
  moveDay(from: Weekday, to: Weekday, today: ISODate): Promise<void>;
  deleteDay(weekday: Weekday): Promise<void>;
  /** Live checks of live duties with date in [from, to]. */
  checks(from: ISODate, to: ISODate): Promise<DutyCheck[]>;
  /** Refuses when `date` is not open on `today` (§3.2), with a DomainError. */
  setCheck(dutyId: UUID, date: ISODate, checked: boolean, today: ISODate): Promise<void>;
}
```

`saveDay` is the only write path for creating and editing duties (`moveDay` only changes their weekday), so "create Saturday when Saturday exists" (DUTY-1) is the same call as an edit. `setCheck` re-checks the window in the repository as well as in the UI, so a stale page left open past midnight can't write a closed occurrence.

## 3. Rules (`src/domain/services/duties.ts`)

Pure functions. `today` is always the logical date from `clock.ts`.

### 3.1 Occurrences

```ts
occurrenceShown(weekday, today): ISODate
// today's weekday → today; yesterday's weekday → yesterday; otherwise → next date with that weekday
```

If a user has only one duty day, the two rules can't clash. If today is Sunday, the Sunday card shows today and the Saturday card shows yesterday.

### 3.2 Open, on time, late

```ts
isOpen(date, today) = date === today || date === addDays(today, -1)
isLate(check)       = check.checkedOn > check.date
```

Checking writes `checkedOn = today`. Before `date` → not open (DUTY-7: never early). After `date + 1` → closed.

### 3.3 Counting and completion

```ts
countsFor(duty, date) = duty.countsFrom <= date && weekdayOf(date) === duty.weekday
occurrenceStatus(duties, checks, date, today):
  'empty'                       // no duty counts for the date
  | 'open'                      // isOpen and not all checked
  | 'done-on-time' | 'done-late'   // all checked; late if any check is late
  | 'missed'                    // closed and not all checked
  | 'upcoming'                  // date > today
```

- **Missed last week** (DUTY-8): for the shown occurrence, a duty is marked if it counted for `date − 7` and has no check there.
- **Badge and "left today"** (DUTY-11, DUTY-12): the unchecked counting duties of today and of yesterday if yesterday is open.

### 3.4 Stats (DUTY-13)

`dutyStats(duties, checks, range, today)` walks every date in the range up to today, keeps the ones with a status other than `empty` and `upcoming`, skips today unless it is done, and counts `done-on-time`, `done-late` and `missed`, overall and per weekday. The analytics page calls it for the period and for the previous one (ANL-2). Five years is about 1,800 dates and a few thousand checks: milliseconds, no SQL aggregation needed.

## 4. UI

### 4.1 Duties page (`/duties`)

```text
Duties                                                        [+ New duties]

narrow (< 720 px)                    medium (720–1079 px)
┌───────────┬──────────────────┐     ┌──────────┬─────────────┐ ┌──────────┬─────────────┐
│ Saturday  │ [✓] Bathroom     │     │ Wednesday│ [ ] Bins    │ │ Saturday │ [✓] Bathroom│
│ Today     │ [✓] Kitchen      │     │ Dec 9    │ [ ] Plants  │ │ Today    │ [ ] Mop  ⟲  │
│ 2 / 4     │ [ ] Mop       ⟲  │     │ 0 / 2    │             │ │ 2 / 4    │ …           │
│      ⋯    │ [ ] Laundry      │     └──────────┴─────────────┘ └──────────┴─────────────┘
└───────────┴──────────────────┘

wide (≥ 1080 px)
┌────────────┐ ┌────────────┐ ┌────────────┐
│ Wednesday  │ │ Friday     │ │ Saturday   │
│ Dec 9 · 0/2│ │ Yesterday… │ │ Today · 2/4│
├────────────┤ ├────────────┤ ├────────────┤
│ [ ] Bins   │ │ [✓] Shop   │ │ [✓] Bathroom│
│ [ ] Plants │ │ [✓] late   │ │ …          │
└────────────┘ └────────────┘ └────────────┘
```

- **Layout:** CSS grid on the page, with media queries at the window widths of DUTY-5: `1fr`, then `repeat(2, 1fr)` at 720 px, then `repeat(n, minmax(0, 1fr))` at 1080 px, where `n` is the number of cards (set as a CSS variable). Each card is itself a grid: `grid-template-columns: 8rem 1fr` below 1080 px, one column at 1080 px and above. Duty text uses `overflow-wrap: anywhere` (NFR-18).
- **Card:** a `<section>` with the weekday as its heading. The day part shows the weekday, "Today", "Yesterday · late until tonight" or the date, and `done / total`. The checklist is a list of native checkboxes, each labelled with the duty text. A late check shows a "late" tag. "⟲" is the *Missed last week* marker, with a tooltip and screen-reader text. A ⋯ menu holds *Edit* and *Delete*.
- **States:** today's card gets the accent border. An open yesterday card gets a muted accent. Read-only cards (next occurrence) render disabled checkboxes with "Next: Wed, Dec 9".
- **Editor** (dialog, used for *New duties* and *Edit*): a weekday select, then one text field per duty. Enter in the last field adds a row, × removes one, and a pasted multi-line text becomes one row per line. Picking a weekday that has duties loads them and shows the DUTY-1 note. *Save* calls `saveDay`. If any existing duties were removed, a `ConfirmDialog` lists them first (DUTY-4). When editing, changing the weekday is a move: *Save* calls `moveDay` and then `saveDay` on the new weekday, after the DUTY-3 confirmation if that weekday already has duties.
- **Delete:** `ConfirmDialog` from the ⋯ menu, with the DUTY-4 wording, then `saveDay(weekday, [])`.

### 4.2 Daily view section (DUTY-11)

`useDay` gains a `duties` query: all live duties (a handful of rows, cached for the session) plus `checks(date − 7, date)`, which covers the viewed date, yesterday's open occurrence and the "missed last week" lookups. The section reuses the card's checklist component:

```text
├──────────────────────────────────────────────┤
│  DUTIES · Saturday              3 of 5 left  │
│  [✓] Bathroom   [ ] Mop ⟲   [ ] Laundry …    │
│  2 left from Friday, can still be done today │
│  [ ] Shop  [ ] Bins                          │
│                                  All duties →│
├──────────────────────────────────────────────┤
```

Its checkboxes join the daily view's focus order (DAY-3), before the habits.

### 4.3 Navigation badge (DUTY-12)

A `useDutiesLeft()` hook (duties plus `checks(today − 1, today)`) feeds a badge on the *Duties* nav link. It shares the TanStack Query keys with the page and the daily view, so a check anywhere updates all three through one optimistic update. `useToday()` is computed at render time and nothing re-renders the navigation at the day boundary today. V1.6 adds a small timer to `useToday()` that re-renders at the next day-start hour (and on window focus), so the badge, the page and the daily view move to the new day by themselves.

### 4.4 Analytics (DUTY-13)

A *Duties* section below the habit cards, rendered only when `duties.list()` is non-empty or the period has checks. One summary row (on time · late · missed of N, with the previous period beside each) and a per-weekday table.

## 5. Export and import (DUTY-14)

**Export format 2.** The file gains two arrays, `duties` and `dutyChecks`, with the usual column mapping (V1.5 §2.1). `schemaVersion` becomes 4.

- **Tombstones:** a duty tombstone carries only `id` and timestamps. On a replace, its other required columns get placeholders that pass the table's checks: `weekday 'mon'`, `title '-'`, `counts_from` = the date of `createdAt`. A check tombstone carries `dutyId` and `date` (its natural ID parts), and `checkedOn = date` as a placeholder.
- **Upgrade:** `upgradeFormat1To2(file)` adds empty `duties` and `dutyChecks` arrays, the first link in the chain V1.5 §2.1 planned for. A format-1 file from V1.5 imports unchanged otherwise.
- **Validation:** `dutyChecks.id` must equal `naturalId('duty_check', dutyId, date)`, and every `dutyId` must resolve (IMP-2). Checks are not re-validated against the open window: imported history is accepted as it was recorded.
- **Replace:** `duty_checks` then `duties` join the children-first delete order, and are inserted after `habits`.
- **Merge:** the same upsert with "newer wins". Two devices that each created a Saturday list keep both lists' duties on one Saturday card (DUTY-1 by construction, §2.1). Duplicates are allowed (DUTY-1).
- The import preview (IMP-6) lists duties and duty checks like the other kinds.

## 6. Testing

- **Rules (`duties.test.ts`):** occurrence shown for every weekday against every `today`; open window at the boundaries (the day before, the day, the day after, two days after); day-start hour at 1 a.m. still meaning yesterday; on time vs late; `countsFor` with a duty created mid-week and on the day itself; missed-last-week; stats over a period with on-time, late, missed, empty and today-not-done occurrences.
- **Repository (Node driver):** `saveDay` insert, update, remove (with checks soft-deleted), and empty list; 50-duty limit; `moveDay` to an empty and to an existing weekday, with `countsFrom` reset; `setCheck` refuses early and closed dates; check → uncheck → check revives the same row.
- **Components (jsdom + axe):** the editor (existing weekday switches to edit, paste multi-line, remove asks to confirm), card states, the daily view section, the badge label, the analytics section hidden with no duties.
- **Layout:** a component test asserts the grid classes for each breakpoint, and a manual check at 360, 720 and 1080 px with 1, 3 and 7 cards.
- **Transfer:** the NFR-14 round trip with duties; a format-1 file imports; merge rules for duties and checks.
- **Upgrade:** a V1.5 database migrates to schema 4 with its data unchanged (`tests/upgrade.test.ts`).

## 7. Open questions

1. **Window or content width for the breakpoints?** DUTY-5 states window widths, as asked. The navigation takes about 200 px, so at a 1080 px window the cards get about 850 px: seven cards would be about 115 px each. If that feels cramped, the wide layout could switch at a 1080 px *content* width instead (a container query), which needs a window of about 1280 px.
2. **Reminder for habits too?** The "left today" line could also mention habits still due today. Not in V1.6.
