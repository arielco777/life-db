# Life DB V2.2 — Requirements

> Builds on: [V1 requirements](../v1/requirements.md) (Goals, GOAL; Analytics, ANL) · [V2.0 requirements](../v2.0/requirements.md) · [V2.0.1 requirements](../v2.0.1/requirements.md) · [V2.1 requirements](../v2.1/requirements.md)
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

V2.2 is the third version of Advanced Analytics: **goals ↔ habits**. It answers:

- Will I reach this goal by its target date at the pace I'm going?
- How fast am I actually moving toward it?
- Are the habits I linked to this goal holding up?

Until now, a numeric or manual goal kept only its current value: "7 of 20 books" didn't say when each book was added. V2.2 starts keeping a **progress history** (GOAL-8), so pace can follow recent progress rather than assume it was steady from the start. This is the one data change: a new table, a migration and export format 3. Everything else is computed on the device, as in V2.0 and V2.1 (NFR-23, NFR-28).

## 2. Scope

### 2.1 In scope (V2.2)

| Area | Requirements |
| --- | --- |
| Progress history | GOAL-8 |
| Pace and the on-track verdict | PACE-1..4 |
| Overdue milestones | PACE-5 |
| Progress chart | PACE-6 |
| Linked habits on the goal page | PACE-7 |
| Goals tab | PACE-8 |
| Updated earlier requirements | GOAL-4, GOAL-7, ANL-4, ANL-5, EXP (see §5) |

### 2.2 Out of scope (V2.2)

| Item | Status |
| --- | --- |
| Pace for goals without a target date | Not planned. They show their progress as today, with no pace (PACE-1) |
| A combined "goal health" score from linked habits | Not planned. Each habit shows its own numbers (PACE-7) |
| A setting for the pace rule (PACE-4) | Later. The rule is one object passed to the functions, like V2.1's (design §3.1) |
| Editing or deleting single history points | Later, to be decided. Changing the current value records a new point |
| Whether linked-habit consistency is connected to goal progress | Later, with V2.1's engine, once history has built up |
| Reminders when a goal falls behind | Not planned |
| Progress history in the CSV and Markdown exports | Not planned. It is in the JSON export (§5) |

## 3. Glossary

| Term | Meaning |
| --- | --- |
| **Progress history** | The dated values a numeric or manual goal had over time (GOAL-8). Milestone goals already have theirs: each milestone's completion date |
| **Amount** | What a goal measures: the current value for numeric goals, the percentage for manual goals, the number of completed milestones for milestone goals |
| **Goal target** | The amount that means done: the numeric target, 100%, or the number of milestones |
| **Goal start** | The goal's start date, or the date it was created when it has none |
| **Pace** | How fast the amount grew over the pace window (PACE-2) |
| **Pace window** | The last 90 days, or the time since the goal start when that is shorter |
| **Estimated finish** | When the goal target would be reached if the pace holds (PACE-3) |

## 4. Functional requirements

### 4.1 Progress history (GOAL)

**GOAL-8 Progress history.** The app SHALL record a numeric or manual goal's amount each time it changes: when the goal is created with an amount, and when the current value or the percentage is edited.
- One point per goal, mode and **logical date** (SET-4). Several changes in a day keep the last one.
- Points are kept per mode, so switching a goal from numeric to manual and back keeps both histories.
- Deleting a goal deletes its history with it (soft, like its milestones).
- **On upgrade**, each existing numeric or manual goal with an amount gets one point: its current amount, dated the day the goal was last changed. That is the best date known for it.

### 4.2 Pace (PACE)

**PACE-1 Which goals.** A goal SHALL have a pace when it is **active**, has a **target date**, and has a goal target to measure:
- numeric goals with a target above 0;
- manual goals (the target is 100%);
- milestone goals with at least one milestone.

Goals that are not started, paused, completed or abandoned, and goals without a target date, have no pace. They show their progress as before.

**PACE-2 Pace.** The pace SHALL be the growth of the amount over the pace window, per day:

> pace = (amount today − amount at the start of the window) / days in the window

- **Amount on a past date:**
  - numeric and manual goals: from the progress history, drawn as a line between points. Before the first point, the line runs from **0 at the goal start** to that point. This is the fallback that covers goals with little or no history: a straight line from the start;
  - milestone goals: the number of milestones completed on or before that date.
- **Amount today:** the goal's current value, percentage or completed milestones.

**PACE-3 Estimated finish.** With a pace above 0, the estimated finish SHALL be today plus the days the rest of the goal target needs at that pace. It is shown as a month and year when more than 60 days away ("around Feb 2027"), as a date otherwise.

**PACE-4 Verdict.** Each goal with a pace SHALL show one verdict, in words:

| Verdict | When |
| --- | --- |
| **Reached** | The amount is at or past the goal target |
| **Not enough data** | Fewer than 14 days since the goal start |
| **Behind** | The target date has passed; or the pace is 0 ("no progress in the last 90 days"); or the estimated finish is after the target date |
| **Ahead** | The estimated finish is earlier than the target date by at least 10% of the goal's span (goal start to target date) |
| **On track** | Otherwise: the estimated finish is on or before the target date |

The numbers (90-day window, 14 days, 10%) live in one rule object passed to the functions, with these values as its defaults (design §3.1). A later version may let the user change them in Settings. V2.2 has no such setting.

### 4.3 The goal page

**PACE-5 Overdue milestones.** A milestone that isn't done and whose target date has passed SHALL be marked **Overdue**, in words. A goal with overdue milestones says how many ("2 overdue milestones") next to its verdict. This applies to every goal with milestones, whatever its mode and status, except completed and abandoned goals.

**PACE-6 Pace section and chart.** The goal page SHALL gain a *Pace* section, for goals with a pace (PACE-1):
- one sentence with the amount, the pace, the estimated finish and the verdict:
  - "7 of 20 books · about 1.4 books a month over the last 90 days · at this pace, done around Sep 2027, after your target date (Jun 30, 2027) · **Behind**"
  - "60% · about 1.9% a week · done around May 2027, before your target date (Dec 31, 2027) · **Ahead**"
  - "3 of 8 milestones · about 1 every 5 weeks · done around Jun 2027, after your target date (Mar 1, 2027) · **Behind**"
- the pace reads in the most natural unit: per day when at least 1 a day, per week when at least 1 a week, per month when at least 1 a month, otherwise "1 every N weeks" (up to 8 weeks) or "1 every N months". So 1 book every 3 weeks reads "1.4 books a month", and 1 milestone every 5 weeks reads "1 every 5 weeks";
- a **progress chart**: the amount over time from the goal start to today, with the goal target as a horizontal line and the target date marked. The assumed part before the first history point (PACE-2) is drawn dashed. Hand-drawn SVG, with the table view and keyboard readout V1's charts have.

Goals without a pace that have a progress history still get the chart, without the sentence.

**PACE-7 Linked habits.** The goal page's linked habits (GOAL-5) SHALL each show:
- the habit's measure over the **last 30 days** (V2.0's measure): "done 70% of scheduled days", "averaged 24 pages";
- its trend (TRND-3): "↘ down from 85%";
- a link to its history (HIST).

There is no combined score across the habits. Archived linked habits are listed last, marked "(archived)", without a measure or trend.

### 4.4 Analytics

**PACE-8 Goals tab.** The goal summary on the Analytics *Goals* tab (ANL-4, ANL-8) SHALL gain a **Pace** column with the verdict, the estimated finish and the overdue-milestone count.
- **Default order:** Behind, On track, Ahead, Not enough data, Reached, then goals without a pace in their existing order.
- The status and category filters stay as they are.

## 5. Changes to earlier requirements

- **GOAL-4 Progress:** changes to a numeric goal's current value and to a manual goal's percentage are recorded in the progress history (GOAL-8).
- **GOAL-7 Edit / delete:** deleting a goal also deletes its progress history (soft).
- **ANL-4 Goal summary** gains the Pace column and the default order of PACE-8.
- **ANL-5 Derived, not stored** still holds: the progress history is source data the user entered, not a stored result. Pace, verdicts and estimated finishes are computed, never stored.
- **Export (V1.5, V1.6):** the JSON export becomes **format 3**, with a `goalProgress` array. Format 1 and 2 files still import: they get an empty history, so their goals use the straight-line fallback (PACE-2). Merging uses the same rules as other rows, by natural ID and last change.

## 6. Non-functional requirements

All earlier NFRs still apply. With the NFR-1 dataset (5 years × 30 habits), plus 50 goals with 3 years of progress history:

- **NFR-30 Goal speed.** A goal page with its pace, chart and linked habits SHALL render in under 200 ms. The Goals tab with the Pace column SHALL render in under 300 ms.
- **NFR-31 Facts for later.** Pace, estimated finish and verdict SHALL come from pure functions in `src/domain/services/` that return plain data, as NFR-23 says.
- **NFR-32 Accessible progress.** The progress chart SHALL be readable through its table view and keyboard readout and pass axe. Verdicts and "Overdue" are words, never color alone.
