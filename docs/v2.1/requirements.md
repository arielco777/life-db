# Life DB V2.1 — Requirements

> Builds on: [V1 requirements](../v1/requirements.md) · [V2.0 requirements](../v2.0/requirements.md) · [V2.0.1 requirements](../v2.0.1/requirements.md)
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

V2.1 is the second version of Advanced Analytics: **correlations**, called **connections** in the app. It answers questions like:

- Is my mood better on days I exercise?
- Do I sleep less after a day with a lot of coffee?
- How do my habits go during vacations?
- What is different on days my journal is tagged *stressed*?

Every answer is a plain comparison, **days with X vs days without**: two averages and two day counts, never a statistical score. Everything is computed on the device from the existing data, never stored. V2.1 adds no tables, no migration and no export format change. Like V2.0 (NFR-23), the calculations are pure functions that return plain facts, so the V4 AI companion can reuse them.

**A connection is not a cause.** Every place that shows one says so.

## 2. Scope

### 2.1 In scope (V2.1)

| Area | Requirements |
| --- | --- |
| What can be compared | CORR-1, CORR-2 |
| Lags | CORR-3 |
| The comparison and its rule | CORR-4, CORR-5 |
| Connections tab: strongest connections, compare | CORR-6..9 |
| Updated earlier requirements | ANL-8 (see §5) |

### 2.2 Out of scope (V2.1)

| Item | Status |
| --- | --- |
| A setting for the rule (CORR-5): minimum days, minimum difference | Later. The rule is one object passed to the functions, so a setting only has to supply it (design §2.1) |
| Lags of more than one day | Later. Lags are a list in the same object (CORR-3) |
| A statistical score (correlation coefficient, p-value) | Not planned. Results stay "with vs without" |
| Comparing more than two things at once | Not planned for now |
| Duties as factors or outcomes | Later, to be decided. They happen once a week, too seldom to compare |
| Goals | V2.2 (goals ↔ habits) |
| Events or tags as outcomes | Not planned. Only habits have a value to compare |
| Notifications about new connections | Not planned |

## 3. Glossary

| Term | Meaning |
| --- | --- |
| **Factor** | The "X" of a comparison: something each day either has or hasn't (CORR-1) |
| **Outcome** | The "Y": a habit whose value is compared between the two groups of days (CORR-2) |
| **With days / without days** | The days on which the factor was present / absent, after the lag (CORR-3) |
| **Lag** | How many days the outcome comes after the factor: 0 (same day) or 1 (next day) |
| **Connection** | A factor, an outcome and a lag whose with and without groups differ by the rule (CORR-5) |
| **Difference score** | How big the difference is, from 0 to 1, comparable across habits. The same formula as V2.0's change score (TRND-2) |

## 4. Functional requirements

### 4.1 What is compared

**CORR-1 Factors.** A factor SHALL be one of these. Each day of the period is a *with* day, a *without* day, or *unknown* (left out of the comparison):

| Factor | With | Without | Unknown |
| --- | --- | --- | --- |
| A **yes/no** habit | Done on a scheduled day | Not done on a scheduled day | Days it isn't scheduled, rest days, days outside its lifetime |
| A **number or duration** habit with a **daily target** | Logged and the target is met | Logged and the target is missed | Days not logged |
| A **number, duration or rating** habit without a daily target | Logged above its median for the period | Logged at or below its median | Days not logged |
| An **event name** | Inside any event with that name | Every other day | None |
| A **journal tag** | A journal entry that day carries the tag | Journal entries that day, none carry it | Days with no journal entry |

- A **daily target** is a target whose period is a day. Weekly and monthly targets can't be judged on one day, so those habits use the median split.
- The **median** is taken over the habit's logged days in the period. When more than 80% of the logged days fall on one side (for example a rating that is almost always 7), the habit isn't offered as a factor for that period: the other side would be nearly empty.
- **Events are grouped by name**, ignoring case and spaces at the ends, so three "Vacation" events over the years make one factor with all their days. An event that lasts a day counts for that day.
- Archived habits can be factors in *Compare* (CORR-8), not in *Strongest connections* (CORR-7).

**CORR-2 Outcomes.** An outcome SHALL be a habit. Its value on a day is:

| Type | Value | Days it has one |
| --- | --- | --- |
| yes/no | 1 done, 0 not done | Scheduled days in its lifetime, rest days left out |
| number, duration | The logged value | Logged days |
| rating | The logged rating | Logged days |

The outcome's result for a group of days is the average of these values: a completion rate for yes/no habits, an average per logged day for the others (the same measure as V2.0's `measureOf`).

A habit is never compared with itself, at any lag.

**CORR-3 Lags.** A comparison SHALL have a lag of **0** (factor and outcome on the same day) or **1** (outcome on the day after the factor). With a lag of 1, the outcome on May 4 is compared against the factor on May 3.
- The lags offered come from one list (`lags: [0, 1]`). Adding a lag later, say 2 or 7, means adding it to that list: the comparison, the wording and *Compare* SHALL work for any lag in it without other changes.

### 4.2 The comparison and its rule

**CORR-4 Comparison.** For a factor, an outcome and a lag over the period, the comparison SHALL give:
- the outcome's average on *with* days and on *without* days, and how many days each group has;
- the **difference score**, computed like V2.0's change score (TRND-2) between the two averages:
  - yes/no outcome: the difference in completion rate, in points (0.80 vs 0.55 is 0.25);
  - rating: the difference divided by the scale's span;
  - number and duration: the difference divided by the larger of the two averages;
- the **direction**: is the outcome higher or lower on *with* days?

A day counts only when the factor is known on it (after the lag) and the outcome has a value on it.

**CORR-5 The rule.** A comparison SHALL count as a **connection** when:
- each group has **at least 14 days**, and
- the difference score is **at least 0.10**.

Otherwise it is **no clear connection**, or **not enough data** when a group has fewer than 14 days.
- The numbers (14 days, 0.10, the lags) live in one rule object passed to the functions, with these values as its defaults. A later version may let the user change them in Settings (design §2.1). V2.1 has no such setting.

### 4.3 Connections tab

**CORR-6 The tab.** Analytics SHALL gain a **Connections** tab, after *Overview*. It shows the period picker (ANL-8).
- **Default period:** when the URL has no period, the tab uses the **last 90 days** (a custom range ending today). A period picked on another tab is kept when switching, as ANL-8 says.
- Below the picker, one line: *"A connection means two things tend to happen together. It doesn't prove one causes the other."*
- With periods shorter than 28 days, no comparison can reach 14 days on each side. The tab then says *"Pick a period of at least 4 weeks to look for connections."* instead of an empty list.

**CORR-7 Strongest connections.** The tab SHALL list up to **5** connections with the highest difference score in the period, highest first.
- Factors and outcomes are habits that aren't archived, event names and journal tags.
- **One per pair:** for a factor and an outcome, only the lag with the highest score is listed. When two habits each appear as the other's factor, only the higher of the two is listed.
- Ties go to the comparison with more days in its smaller group.
- Each is one plain sentence with both averages and both day counts:
  - "On days you did **Exercise**, **Mood** averaged 7.4, compared with 6.3 on other days (42 vs 38 days)."
  - "The day after more than 2 cups of **Coffee**, **Sleep** averaged 6.5 h, compared with 7.2 h (31 vs 49 days)."
  - "During **Vacation**, you did **Reading** on 85% of scheduled days, compared with 52% (20 vs 70 days)."
  - "On days your journal is tagged **#stressed**, **Mood** averaged 5.1, compared with 7.0 (16 vs 58 days)."
- With a target on the outcome, the sentence ends with whether *with* days are closer to it ("closer to your target") or further from it. Without a target it stays neutral.
- Each habit name links to its page. Each sentence has a *Compare →* link that opens it in *Compare* (CORR-8).
- With nothing qualifying: *"No clear connections in this period."*

**CORR-8 Compare.** Below the list, a **Compare** section SHALL let the user pick:
- **When:** a factor. A dropdown grouped by *Habits*, *Events* and *Journal tags*, archived habits marked "(archived)";
- **Look at:** an outcome habit, except the habit picked in *When*;
- **Timing:** *Same day* or *Next day*, one option per lag in the list (CORR-3; a lag of n reads "n days later").

It then shows the result, even when there is no clear connection:
- the sentence, worded as in CORR-7;
- two bars, *with* and *without*, each labelled with its average and day count;
- the verdict: **Connection**, **No clear connection** (with the difference) or **Not enough data** (with how many days each side has and that 14 are needed).

The choices are kept in the URL (`tab=connections&when=habit:<id>&look=<id>&lag=1`), so going back, or a *Compare →* link, restores them.

**CORR-9 Wording.** Sentences SHALL follow the factor's kind:

| Factor | With | Without |
| --- | --- | --- |
| yes/no habit | "On days you did Exercise" | "other days" |
| daily target | "On days Coffee met its target (at most 2 cups)" | "days it didn't" |
| median split | "On days with more than 2 cups of Coffee" (rating: "On days Energy was above 6") | "other days" |
| event name | "During Vacation" | "other days" |
| journal tag | "On days your journal is tagged #stressed" | "other journal days" |

With a lag of 1, "On days …" becomes "The day after …" ("The day after you did Exercise"). The outcome part reads "Mood averaged 7.4" (number, duration and rating, with the unit) or "you did Reading on 85% of scheduled days" (yes/no).

## 5. Changes to earlier requirements

- **ANL-8 Tabs** (V2.0.1) gain **Connections** after *Overview*: Overview, Connections, Habits, Duties, Goals. Connections shows the period picker. When the URL has no period, Connections uses the last 90 days and the other tabs keep their default (month).

## 6. Non-functional requirements

All earlier NFRs still apply. With the NFR-1 dataset (5 years × 30 habits):

- **NFR-27 Connections speed.** The Connections tab SHALL render *Strongest connections* in under 500 ms for the last 90 days, and in under 1.5 s for *All time*, with a loading state meanwhile. A *Compare* result SHALL update in under 100 ms after a choice changes.
- **NFR-28 Facts for later.** Factors, comparisons and the strongest list SHALL come from pure functions in `src/domain/services/` that return plain data, as NFR-23 says. The UI only formats them.
- **NFR-29 Accessible results.** The *Compare* bars SHALL carry their averages and day counts as text and pass axe. The verdict is in words, never color alone.
