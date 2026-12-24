# Life DB V1.2.4 — Requirements

> Builds on: [V1 requirements](../v1/requirements.md) (Daily view, DAY; Goals, GOAL; NFR-1) · [V2.2 requirements](../v2.2/requirements.md)
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

V1.2.4 is named after the app version it ships as (see the naming rule in the [roadmap](../../life-db-developer-overview.md#19-roadmap)). It is a performance patch for the daily view's **goals section** (DAY-1 item 4, GOAL-5).

The section lists every active goal linked to a habit active that day, and the whole list re-renders whenever an entry is saved. With many such goals the daily view slows down:

| Dataset | Goals in the section | Day switch | Save shown |
| --- | --- | --- | --- |
| NFR-1 (5 years × 30 habits, 60 goals) | ~60 | 51 ms | 23 ms |
| NFR-1 + 50 active goals linked to 2 habits each | ~110 | 82 ms | 30 ms locally; 170–185 ms on CI runners |

NFR-1's budget for showing a save is **50 ms**. The 1.2.3 release found this, and PR #121 took the extra goals out of the shared perf seed, so the daily-view budget isn't currently tested with many goals. V1.2.4 fixes the section and puts that case back under test for good (NFR-33).

It has no data change, no migration and no export change.

## 2. Scope

### 2.1 In scope

| Area | Requirements |
| --- | --- |
| What the goals section shows | DAY-6 |
| What a save re-renders | DAY-7 |
| Performance with many linked goals | NFR-33 |
| Updated earlier requirements | DAY-1 (see §4) |

### 2.2 Out of scope

| Item | Status |
| --- | --- |
| Hiding goals from the daily view one by one | Later, to be decided |
| Changing the habits section's rendering | Not needed: it isn't where the time goes. NFR-33 covers the whole view, so a regression there still fails |
| Virtualised (windowed) lists | Not needed at these sizes (design §4) |

## 3. Functional requirements

**DAY-6 Goals section: the most relevant first, the rest on request.** The daily view's goals section SHALL list the same goals as before (active goals with a habit active on the date, GOAL-5), in this order:
1. goals marked for the date's month (GOAL-6);
2. then by priority, high to low;
3. then in the goals' own order (the Goals page order).

- It SHALL show the first **5**. When more qualify, a button below them reads **"Show N more goals"**. Pressing it shows the rest; the button then reads **"Show fewer goals"**.
- Goals not shown are **not rendered at all**, not just hidden.
- The choice is remembered for the session: once expanded, the section stays expanded on other days until it's collapsed again or the app restarts.
- The section title gives the full count when some are hidden: "Goals (5 of 23)".
- Each goal row is unchanged: its title linking to the goal, each linked habit's status for the day, and the progress bar.
- **Keyboard:** the button is a real `<button>` with `aria-expanded`. After expanding, focus stays on it. After collapsing, focus stays on it and the hidden rows are gone.

**DAY-7 Saving re-renders only what changed.** Saving an entry SHALL re-render only:
- the saved habit's own row in the habits section and whatever reads its value (target feedback, DAY-5);
- the goal rows that link **that** habit.

Goal rows that don't link the saved habit SHALL NOT re-render. The same holds for an entry deleted or cleared.

## 4. Changes to earlier requirements

- **DAY-1 Layout** item 4 becomes: *Goals with habits linked for that day (GOAL-5): the 5 most relevant, and the rest on request (DAY-6).*

## 5. Non-functional requirements

All earlier NFRs still apply.

- **NFR-33 Daily view with many goals.** With the NFR-1 dataset **plus 50 active goals each linked to 2 habits** (about 110 goals qualifying on a weekday), the daily view SHALL meet NFR-1's budgets:
  - day switch under **150 ms**, with the goals section collapsed and with it expanded;
  - a save shown in under **50 ms**, with the section collapsed and expanded.

  The perf suite SHALL keep a daily-view test on this dataset permanently, separate from the shared seed's defaults, so later changes to the seed can't drop it. A render-count test SHALL check DAY-7: saving one habit re-renders exactly the goal rows linked to it.
