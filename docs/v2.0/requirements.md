# Life DB V2.0 — Requirements

> Builds on: [V1 requirements](../v1/requirements.md) (Basic analytics, ANL) · [V1.7 requirements](../v1.7/requirements.md)
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

V2 is **Advanced Analytics**. It ships in four versions, each released on its own (§2.3). V2.0 is the first: **long-term statistics and trends**.

V1's analytics answer "how did this week or month go?". V2.0 answers the longer questions:

- How has this habit gone over its whole life, year by year? What were its best and worst months, and its records?
- Is it going up, down or holding steady lately?
- Across all habits, what changed recently?

Everything is computed on the device from the existing data, never stored (ANL-5). V2.0 adds no tables, no migration and no export format change. The calculations return plain facts (numbers, dates, directions), so the V4 AI companion can reuse them to answer questions like "why haven't I been sleeping well?".

## 2. Scope

### 2.1 In scope (V2.0)

| Area | Requirements |
| --- | --- |
| All-time period and long charts | ANL-6, ANL-7 |
| Habit history | HIST-1..5 |
| Trends | TRND-1..4 |
| Updated earlier requirements | ANL-1, ANL-2, ANL-3 (see §5) |

### 2.2 Out of scope (V2.0)

| Item | Status |
| --- | --- |
| Correlations between habits, events and tags | V2.1 |
| Goal ↔ habit analysis, goal pace | V2.2 |
| Life timeline | V2.3 |
| Tabs on the Analytics page | V2.0.1 (ANL-8) |
| A setting for what counts as a change (TRND-2) | Not planned. The rule is fixed |
| Charting library | Not planned. Charts stay hand-drawn SVG, like V1's |
| Trends for duties | Later, to be decided |

### 2.3 The V2 plan

| Version | App version | Contents |
| --- | --- | --- |
| **V2.0** | 1.2.0 | Long-term statistics and trends (this spec) |
| V2.0.1 | 1.2.1 | Polish: styling, page fixes, search in the navigation, Analytics tabs ([spec](../v2.0.1/requirements.md)) |
| V2.1 | 1.2.2 | Correlations: for example mood on days with and without exercise, or coffee one day and sleep that night ([spec](../v2.1/requirements.md)) |
| V2.2 | 1.2.3 | Goals ↔ habits: how consistent a goal's linked habits are, and whether a goal will be reached at its current pace ([spec](../v2.2/requirements.md)) |
| V1.2.4 | 1.2.4 | Performance: the daily view's goals section with many linked goals ([spec](../v1.2.4/requirements.md)) |
| V1.2.5 | 1.2.5 | Write integrity: Lock now saves first, ordered writes ([spec](../v1.2.5/requirements.md)) |
| V1.2.6 | 1.2.6 | Life timeline: life events, goals, milestones, habits started and stopped, and the changes V2.0 finds, in one chronology ([spec](../v1.2.6/requirements.md)) |

V2.1 to V2.3 get their own specs when their turn comes. From 1.2.4 on, specs are named after their app version (roadmap §19), so V2.3 became V1.2.5, then V1.2.6 when the write-integrity patch took 1.2.5.

## 3. Glossary

| Term | Meaning |
| --- | --- |
| **Lifetime** | A habit's dates from its start date to its end date, or to today if it hasn't ended |
| **Measure** | The one number that sums up a habit over a span of days: completion rate (yes/no), average per logged day (number, rating), average per active day (duration) |
| **Recent window** | The last 30 days, ending today |
| **Baseline window** | The 90 days just before the recent window |
| **Trend** | How the measure in the recent window compares with the baseline: up, down, steady, or not enough data |
| **Change score** | How big a trend is, from 0 to 1, comparable across habits (TRND-2) |
| **Rolling average** | The average of the last few chart bars at each bar, drawn as a line to smooth out noise |

## 4. Functional requirements

### 4.1 Long periods (ANL)

**ANL-6 All time.** The Analytics period picker SHALL offer **All time**: from the earliest start date of any habit, including archived ones, to today.
- All time has no previous period. The comparison column (ANL-2) shows "—".
- The period is kept in the URL like the others (`?period=all`).

**ANL-7 Long charts.** A chart groups its bars by **day** for periods up to 62 days (as in V1), by **week** up to 2 years (730 days), and by **month** beyond that. A month bar rolls up like a week bar: done days for yes/no habits, the sum for numbers and durations, the average for ratings.

### 4.2 Habit history (HIST)

The habit's page (`/habits/:id`) gains a *History* section. A *History* link on each Analytics card opens it.

**HIST-1 Lifetime chart.** A chart of the habit over its whole lifetime, grouped as ANL-7 says, with the rolling average (TRND-1).

**HIST-2 Year by year.** A table with one row per calendar year of the habit's lifetime, newest first:

| Type | Columns |
| --- | --- |
| yes/no | done / expected, completion %, longest streak that year |
| number | average, total, days logged |
| duration | total, average per active day, days logged |
| rating | average, lowest, highest, days logged |

The first and last years are partial: their row says so ("from Mar 14", "so far").

**HIST-3 Best and worst months.** The month with the best measure and the month with the worst, among months with **at least 10 days logged** (yes/no: at least 10 scheduled days).
- With a target, "best" follows its direction: highest for `at least`, lowest for `at most` (fewer coffees is better).
- Without a target, there is no "better": the labels are **Highest month** and **Lowest month**.
- With fewer than 2 qualifying months, the section says there isn't enough history yet.

**HIST-4 Records.**
- yes/no: the longest streak ever, with its dates. Streaks count days, or weeks for N-per-week habits (as ANL-1 does).
- number, duration, rating: the highest and lowest logged day, with their dates. With a target, they are labelled **Best day** and **Worst day** following its direction.

**HIST-5 Archived and ended habits.** History works the same for archived and ended habits. Their lifetime ends at their end date, or at the last day they were active.

### 4.3 Trends (TRND)

**TRND-1 Rolling average.** Charts of number, duration and rating habits, and yes/no charts grouped by week or month, SHALL draw a rolling average line over the bars:
- 7 bars for day charts, 4 for week charts, 3 for month charts;
- empty bars are skipped, and the line is drawn only where at least half the bars of its window have a value;
- the chart's table view (*Show as table*) lists the rolling average next to each value.

Daily yes/no charts have no line: a daily done/not done value doesn't average into anything readable.

**TRND-2 Trend.** Each habit SHALL have a trend that compares its measure in the **recent window** (the last 30 days) with the **baseline window** (the 90 days before).
- **Not enough data** when either window has fewer than 10 logged days (yes/no: fewer than 10 scheduled days), or the habit didn't exist for the whole baseline window.
- The **change score** is:
  - yes/no: the difference in completion rate, in points (0.62 → 0.48 is 0.14);
  - rating: the difference divided by the scale's span (on a 1–10 scale, 6.1 → 7.0 is 0.1);
  - number and duration: the difference divided by the larger of the two measures (2 → 3 cups is 0.33; 0 → 2 cups is 1).
- **Steady** when the score is under 0.10. Otherwise **up** or **down**.
- The trend is the same whatever period Analytics shows. It always looks at today.

**TRND-3 Showing a trend.** Each habit's Analytics card and its page SHALL show the trend as an arrow with words, never color alone: "↗ Up 12% · last 30 days vs the 90 before". With a target, the trend also says whether it's moving toward the target ("toward your target") or away from it. Without a target, it's neutral.

**TRND-4 What changed.** At the top of Analytics, a *What changed* block SHALL list up to **5** habits with the largest change score, largest first, among habits that aren't archived and aren't steady or short of data. Each is one plain sentence with both numbers:
- "Sleep: 6.4 h a night on average in the last 30 days, down from 7.1 h."
- "Exercise: done 48% of scheduled days in the last 30 days, down from 62%."

Each habit's name links to its history. With no qualifying habit: "No big changes in the last 30 days." Like the trends it lists, the block doesn't depend on the period picked below it.

## 5. Changes to earlier requirements

- **ANL-1 Per-habit stats** periods become: week, month (default), year, custom range, **all time** (ANL-6).
- **ANL-2 Period comparison** gains: *All time has no previous period; the comparison shows "—".*
- **ANL-3 Simple chart** becomes: *Each habit SHALL have a simple chart over the period, grouped by day, week or month (ANL-7), with a rolling average where TRND-1 applies.*

## 6. Non-functional requirements

All earlier NFRs still apply. With the NFR-1 dataset (5 years × 30 habits):

- **NFR-21 Analytics speed.** Analytics with *All time* SHALL render in under 500 ms, and with any other period in under 300 ms, including *What changed*.
- **NFR-22 History speed.** A habit's history section SHALL render in under 200 ms.
- **NFR-23 Facts for later.** Trends, year summaries, best and worst months and records SHALL come from pure functions in `src/domain/services/` that return plain data (numbers, dates, directions). The UI only formats them, so V4 can reuse them unchanged.
- **NFR-24 Charts are accessible.** Every new chart element (the rolling average line, month bars) SHALL be readable through the chart's keyboard navigation and table view (as ANL-3's are), and pass axe.
