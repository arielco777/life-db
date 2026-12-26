# Life DB V1.2.6 — Requirements

> Builds on: [V1 requirements](../v1/requirements.md) (GOAL, EVT, HAB) · [V2.0 requirements](../v2.0/requirements.md) (HIST, TRND) · [V2.0.1 requirements](../v2.0.1/requirements.md) (NAV-9)
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

V1.2.6 is the last version of Advanced Analytics (the old V2.3): the **life timeline**. It answers "what happened in my life, and when?" with one page that lists, newest first:

- life events;
- goals started and completed, and milestones reached;
- habits started and stopped;
- habit records (longest streaks, best days and months);
- the months when a habit changed a lot.

Everything comes from data the app already has and is computed on the device, never stored (ANL-5). V1.2.6 adds no tables, no migration and no export format change. Like the rest of V2, the timeline is built by pure functions that return plain data (NFR-23), so the V4 AI companion can reuse it.

## 2. Scope

### 2.1 In scope

| Area | Requirements |
| --- | --- |
| The Timeline page | TIME-1, TIME-2 |
| What's on it | TIME-3..7 |
| Filters and loading | TIME-8, TIME-9 |
| Updated earlier requirements | NAV-9 (see §5) |

### 2.2 Out of scope

| Item | Status |
| --- | --- |
| Journal entries | Not planned. One a day would bury everything else |
| Goal status changes (paused, abandoned) | Not planned for now. They have no date: only completion is dated. A status history would need a new table |
| Duties | Not planned. A weekly checklist doesn't make timeline moments |
| Future items (planned events, goals that start later) | Not planned. The timeline ends today |
| Adding or editing from the timeline | Not planned. Items link to their own pages |
| Exporting the timeline | Not planned |
| A setting for the change rule (TIME-7) | Later, like V2.1's and V2.2's rules |

## 3. Glossary

| Term | Meaning |
| --- | --- |
| **Item** | One line on the timeline: something that happened on a date (or in a month) |
| **Kind** | What an item is about: event, goal, habit, record or change. Milestones count as goals |
| **Change month** | A full calendar month in which a habit's measure differed a lot from the 3 months before it (TIME-7) |

## 4. Functional requirements

### 4.1 The page

**TIME-1 Timeline page.** The app SHALL have a **Timeline** page (`/timeline`), linked in the navigation's *Review* group after Analytics (NAV-9).

**TIME-2 Layout.** The timeline SHALL list items newest first, under a heading per **year** and a subheading per **month**.
- Each item shows its date (or its month, for month items), a kind marker in words with a symbol (never color alone), and one sentence.
- The item's subject (the event, the goal, a milestone's goal, the habit) links to its page.
- Within a day, items keep this order: events, goals, milestones, habits, records. Month items (best months, changes) close their month.
- Items are never dated after today.
- With nothing to show: *"Nothing on your timeline yet. Life events, goals, milestones and habits will appear here as you add them."*

### 4.2 What's on it

**TIME-3 Life events.** Each life event SHALL be one item on its start date: "**Vacation in Spain** · Jun 3–17, 2026", or the date alone for a one-day event (EVT-1). An event still going on reads "since Jun 3". Events that start after today aren't shown.

**TIME-4 Goals and milestones.** For each goal, whatever its status (deleted goals excluded):
- **Started**, on its start date, or on the day it was created when it has none: "Started **Read 20 books**";
- **Completed**, on its completion date (GOAL-2): "Completed **Run a 10k**";
- **Milestone reached**, on each milestone's completion date (GOAL-3): "**Finish chapter 5** · milestone of **Write a novel**".

**TIME-5 Habits.** For each habit, archived ones included (deleted ones excluded):
- **Started**, on its start date: "Started **Meditation**";
- **Ended**, on its end date: "Ended **Coffee limit**";
- **Archived**, on the day it was archived, when it has no end date: "Archived **Evening walk**".

**TIME-6 Records.** For each habit with enough history (the same data as HIST-3 and HIST-4):
- yes/no habits: the **longest streak ever**, on its last day: "Longest **Exercise** streak: 34 days, May 3 – Jun 5";
- number, duration and rating habits: the **best day** (with a target) or **highest day** (without), on its date: "Best **Reading** day: 92 pages";
- every type: the **best month** (with a target) or **highest month** (without), as a month item: "Best **Exercise** month: done 93% of scheduled days".

Records follow HIST-3's and HIST-4's rules: direction from the target, at least 10 days for a month, ties to the most recent. A record moves when it's beaten.

**TIME-7 Big changes.** For each habit and each **full calendar month** of its lifetime before the current month, the timeline SHALL compare the month's measure with the measure over the **3 months before it**, using V2.0's rule (TRND-2):
- both spans need at least 10 logged days (yes/no: 10 scheduled days);
- the score is TRND-2's change score, and a month counts when it is **at least 0.10**.

At most the **3** biggest changes per month are shown, largest first (ties: the habits' order). Each is a sentence with both numbers: "**Sleep**: 6.4 h a night on average in March 2026, down from 7.1 h in the 3 months before." With a target, it adds "toward your target" or "away from your target", as TRND-3 does. Archived habits are included: this is history.

### 4.3 Filters and loading

**TIME-8 Filters.** Above the list:
- **Kinds:** checkboxes for Events, Goals, Habits, Records, Changes, all on by default;
- **Category:** All (the default), each category that has items, in the categories' order, then *No category* when some items have none. An item takes the category of its event, goal or habit; a milestone takes its goal's.

The filters are kept in the URL (`?kinds=events,goals&category=<id>`), so going back restores them. Filters that leave nothing show: *"Nothing matches these filters."*

**TIME-9 Loading by year.** The page SHALL show the current year and the one before first. Older years are added as the user scrolls near the end, and with a *Show earlier years* button for keyboard users. Each year's heading is a real heading, so screen reader users can jump between years.

## 5. Changes to earlier requirements

- **NAV-9 Navigation groups:** *Review* becomes **Analytics, Timeline**, in the sidebar and the drawer alike (NAV-4).

## 6. Non-functional requirements

All earlier NFRs still apply. With the NFR-1 dataset (5 years × 30 habits, 60 goals, 300 life events), plus 50 goals with progress history:

- **NFR-35 Timeline speed.** The first two years SHALL show in under **500 ms** (like *All time* analytics, NFR-21), with a loading state until then. Adding an older year SHALL take under **200 ms**. A filter change SHALL update the list in under **100 ms**.
- **NFR-36 Facts for later.** Timeline items SHALL come from a pure function in `src/domain/services/` that returns plain data (kind, date or month, subject, numbers), as NFR-23 says. The UI only formats them.
- **NFR-37 Accessible timeline.** The items are real lists under year and month headings. Kind markers are words, never color alone. The filters are labelled form controls. The page passes axe.
