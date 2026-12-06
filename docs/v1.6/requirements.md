# Life DB V1.6 — Requirements

> Builds on: [V1 requirements](../v1/requirements.md) · [V1.5 requirements](../v1.5/requirements.md)
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

V1.6 adds **Duties**: things the user must get done on a given day of the week, every week. Saturday might be cleaning day: *clean the bathroom, clean the kitchen, mop the apartment, wash clothes*.

A duty is not a habit. It has no value to measure, no target, no priority and no order of importance. It is a chore the user has committed to doing on that day. Duties are not linked to habits or goals.

V1.6 stays local-only, like V1 and V1.5.

## 2. Scope

### In scope (V1.6)

| Area | Requirements |
| --- | --- |
| Duties | DUTY-1..10 |
| Daily view and navigation | DUTY-11, DUTY-12 |
| Analytics | DUTY-13 |
| Export and import | DUTY-14 |
| Updated earlier requirements | DAY-1, EXP-1, IMP-3 (see §5) |

### Out of scope (V1.6)

| Item | Status |
| --- | --- |
| Duties linked to goals | Not planned. A recurring task that serves a goal is a habit with a weekday schedule, linked to the goal (HAB-5, GOAL-5) |
| Daily or monthly duty lists | Not planned. Duties are weekly only |
| Checking a duty before its day | Not allowed (DUTY-7) |
| System notifications | Later, with reminders in general (V1 §2, "Reminders / notifications") |
| Duties in search, CSV or Markdown exports | Later, to be decided |
| Reordering duties by drag and drop | Later. Duties keep the order they were entered in the editor |

## 3. Glossary

| Term | Meaning |
| --- | --- |
| **Duty** | One thing to do, e.g. "Mop the apartment". It belongs to one weekday |
| **Duty day** | A weekday that has at least one duty, shown as one card on the Duties page |
| **Occurrence** | One calendar date of a duty day, e.g. Saturday, December 12, 2026 |
| **Check** | A duty marked done for one occurrence |
| **On time / late** | A check made on the occurrence's date is on time. One made the next day is late (DUTY-7) |
| **Completed occurrence** | An occurrence where every duty that counts for it (DUTY-9) is checked |

## 4. Functional requirements

### 4.1 Duties (DUTY)

**DUTY-1 Create.** The user can create a duty day by choosing a weekday and entering one or more duties.
- A duty is a short text, 1 to 200 characters after trimming. Empty lines are ignored.
- A duty day holds at most 50 duties.
- WHEN the chosen weekday already has duties THEN the system SHALL open that day for editing instead of creating a second one, and say so ("Saturday already has duties. You're editing it."). There is never more than one card per weekday.
- The same text may appear twice in a day. The system does not check for duplicates.

**DUTY-2 Read.** The Duties page (`/duties`) SHALL show one card per duty day (DUTY-5). Weekdays without duties SHALL NOT be shown. With no duties at all, the page shows a short explanation and *New duties*.

**DUTY-3 Update.** The user can edit a duty day: change the text of a duty, add duties, and remove duties. The user can also move a duty day to another weekday.
- WHEN the new weekday already has duties THEN the moved duties SHALL join that day's list (after its own), and the system SHALL ask first ("Sunday already has 3 duties. Add these 5 to it?"). There is still one card per weekday (DUTY-1).
- Moved duties start fresh on their new day: they count from the date of the move (DUTY-9), so they carry no "Missed last week" marker (DUTY-8) and their earlier checks no longer count in analytics. Every week can be a new week.

**DUTY-4 Delete.** The user can delete a duty day, or remove duties from it while editing.
- Deleting is permanent from the user's point of view: there is no archive and no undo. The duty's check history is deleted with it.
- The system SHALL ask for confirmation before deleting, naming what will be deleted ("Delete Saturday's 5 duties and their history?").
- WHEN saving an edit removes duties THEN the system SHALL ask for confirmation first, listing the removed duties.
- Saving a day with no duties left is a delete of that day, with the same confirmation.

**DUTY-5 Card layout.** Each duty day is a card with two parts: the **day** (weekday name, the date of the occurrence shown, and `done / total`) and the **checklist** of its duties.
- Cards are in weekday order, starting from the user's week start (SET-2).
- In every layout, each card shows the day part **above** the checklist, so duty text has the card's full width and never wraps letter by letter. *(Changed in V1.7: narrow and medium cards first showed the day part beside the checklist, which left the list too narrow to read.)*
- **Narrow windows (under 720 px):** one card per row.
- **Medium windows (720 px to 1279 px):** a two-column grid, cards following each other.
- **Wide windows (1280 px and over):** all cards in one row, side by side.
- Today's card is visually marked. So is a card still open for late checks (DUTY-7).

**DUTY-6 Which occurrence a card shows.**
- The card of today's weekday shows **today**.
- The card of yesterday's weekday shows **yesterday** for the whole of today, so it can still be checked late (DUTY-7).
- Every other card shows its **next occurrence**, read-only, with nothing checked.
- "Today" is the logical date (SET-4, NFR-11).

**DUTY-7 Checking.** The user checks and unchecks a duty with one click or Space, saved instantly (like ENT-5).
- A duty can be checked **on its occurrence's date** (on time) or **on the day after** (late). After that, the occurrence is closed and can no longer change.
- A duty can't be checked before its day. A Wednesday duty done on Tuesday is checked on Wednesday.
- A late check SHALL be shown as late on the card and counted as late in analytics (DUTY-13).
- Unchecking is allowed while the occurrence is open.

**DUTY-8 Missed last time.** WHEN a card shows an occurrence (today, or its next one) THEN each duty that was not checked in the **previous** occurrence of that weekday SHALL carry a small "Missed last week" marker. Nothing is carried over: the duty is already on the list again.

**DUTY-9 Which duties count.** A duty counts for an occurrence when the occurrence is on its weekday and on or after the date it was created or last moved (logical, SET-4). A duty added on Saturday counts for that Saturday. A deleted duty no longer counts for any occurrence, past or future.

**DUTY-10 Weekly reset.** Each occurrence starts with nothing checked. Checks belong to their occurrence's date and stay in the history (DUTY-13).

### 4.2 Daily view and navigation

**DUTY-11 In the daily view.** WHEN the viewed date's weekday has duties THEN the daily view (DAY-1) SHALL show a *Duties* section with that date's checklist, right after life events.
- On **today**, the section opens with a line saying what's left ("3 of 5 duties left today"). WHEN yesterday's occurrence is still open with unchecked duties THEN the section also offers them ("2 duties left from Saturday, can still be done today"), checkable as late.
- On other dates, the section follows DUTY-7: yesterday is checkable as late, earlier dates show what was done and are read-only, future dates are read-only.
- A link opens the Duties page.

**DUTY-12 Navigation.** The navigation gains *Duties*. WHEN today or yesterday's open occurrence has unchecked duties THEN the *Duties* link SHALL show their count as a badge. The badge is labelled for assistive technology ("3 duties left").

### 4.3 Analytics

**DUTY-13 Duty stats.** WHEN at least one duty exists, or any duty history exists in the period, THEN Analytics SHALL show a *Duties* section for the selected period (ANL-1 periods):
- Occurrences in the period (up to today), and how many were **completed on time**, **completed late** and **missed**. An occurrence is completed late when its last check was late. Today's occurrence counts only once completed. An occurrence with no duties counting for it (DUTY-9) is not counted.
- The same per weekday (one row per duty day).
- The previous period next to each number (ANL-2).
- Stats are derived from duties and checks, never stored (ANL-5).

### 4.4 Export and import

**DUTY-14 Data transfer.** Duties and checks are user data: the JSON export (EXP-1) SHALL include them, and import (IMP) SHALL read them with the same replace and merge rules as every other record. An export from V1.5 (no duties) SHALL still import.

## 5. Changes to earlier requirements

- **DAY-1 Layout** gains, after "Life events that cover the date": *Duties for the date's weekday (DUTY-11)*.
- **EXP-1 JSON export** gains *duties and duty checks* in the list of records.
- **IMP-3 Replace** also removes the app's duties and checks.

## 6. Non-functional requirements

All earlier NFRs still apply. In addition:

- **NFR-17 Duty speed.** Checking a duty SHALL update the card, the daily view and the badge within 100 ms (optimistic update, like ENT-5). The Duties page and the analytics section SHALL load in under 200 ms with 7 duty days × 20 duties and 5 years of checks.
- **NFR-18 Layout.** The three card layouts (DUTY-5) SHALL work from 360 px (NFR-8) up. In the wide layout, duty text wraps inside its card and never overflows it.
