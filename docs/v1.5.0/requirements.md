# Life DB V1.5.0 — Requirements

> Builds on: [V1.3.0](../v1.3.0/requirements.md) (MNY) · [V1.3.1](../v1.3.1/requirements.md) (BUD) · [V1.3.2](../v1.3.2/requirements.md) (SAV, DEBT, net worth) · [V1.2.6](../v1.2.6/requirements.md) (TIME) · [V2.0.1](../v2.0.1/requirements.md) (SRCH-6..11) · [V1](../v1/requirements.md) (DAY, SRCH-1..5)
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

Money (V1.3.x) lives on its own page. V1.5.0 brings it into the rest of the app:

- **Search** finds transactions, recurring items and accounts;
- the **daily view** shows the day's money;
- the **timeline** shows money moments: large transactions, budget results, savings and debt milestones, and changes to recurring items.

**Money everywhere** is split in three, by the user's choice:

| Version | Contents |
| --- | --- |
| **1.5.0** | Search, the daily view, the timeline (this spec) |
| 1.5.1 | Analytics: spending as a factor in Connections, spending trends on the Overview |
| 1.5.2 | Smaller money items: splitting a transaction, tags on transactions, more schedules (every 2 weeks, every 3 months…) |

## 2. Scope

### 2.1 In scope

| Area | Requirements |
| --- | --- |
| Money in search | MNY-23..26 |
| Money in the daily view | MNY-27..29 |
| Money on the timeline | TIME-10..15 |
| Updated earlier requirements | SRCH-1, SRCH-4, SRCH-9, DAY-1, TIME-8, AI what changed (see §5) |

### 2.2 Out of scope

| Item | Status |
| --- | --- |
| Money in analytics | V1.5.1 |
| Splitting transactions, tags on transactions, more schedules | V1.5.2 |
| Searching by amount ranges ("over $100") | Later. An exact amount can be searched (MNY-24) |
| Money in the monthly view of habits | Not planned |

## 3. Glossary

| Term | Meaning |
| --- | --- |
| **Money record** | A transaction, a recurring item or an account |
| **Large transaction** | An expense or income at or above the *large* amount (TIME-11), $500 by default. Transfers are never large |
| **Money moment** | A money item on the timeline (TIME-10) |

## 4. Functional requirements

### 4.1 Money in search

**MNY-23 What's searched.** Search (SRCH) SHALL also find:
- **transactions**, by their description and note, and by the name of their spending category and account;
- **recurring items**, by name and note;
- **accounts**, by name and note.

Deleted records are never found. Archived accounts are found, marked *Archived*.

**MNY-24 Amounts.** A search that is an amount ("42.50", "$42.50", "1,200") SHALL also find transactions and recurring items of exactly that amount. Amounts match whatever the cents ("42" finds $42.00, not $42.50).

**MNY-25 Results.** Money results SHALL be grouped as **Transactions**, **Recurring** and **Accounts**, after the existing groups, with the same snippets and highlighting (SRCH-2). A transaction shows its description (or its category when it has none), amount, date and account. Choosing one opens it:
- a transaction: the Money page's Transactions tab with the transaction's dialog open (MNY-8);
- a recurring item: the Recurring tab with the item selected;
- an account: the Accounts tab with the account selected.

**MNY-26 Filters.** The search filters (SRCH-4, SRCH-8) SHALL work with money:
- **Record types** gain *Transactions*, *Recurring* and *Accounts*;
- **Date range** applies to transactions by their date, and not to recurring items or accounts;
- **Category** (life categories) and **Tag** don't apply to money. While either is set, money results aren't shown;
- browsing without text (SRCH-9) works for money types too: the *Transactions* type alone lists transactions, newest first.

### 4.2 Money in the daily view

**MNY-27 Money section.** WHEN the user has at least one account THEN the daily view (DAY-1) SHALL show a **Money** section for the viewed date, after *Goals* and before *Journal*, with:
- the day's totals: *"Spent $42.10 · Received $1,200"* (spending excludes transfers; each part shown only when not zero);
- the day's **transactions**, newest first, each with its description (or category), amount and account. More than 5 are folded: *Show 3 more*;
- **recurring items due** on that date and not yet recorded or skipped (MNY-17), each with **Record** and **Skip**, as on the Recurring tab;
- **Add transaction**, opening the transaction dialog (MNY-7) with the viewed date filled in.

With nothing on that date, the section shows only *"No money today."* (or *"No money on this day."* for other dates) and *Add transaction*.

**MNY-28 Opening and editing.** Selecting a transaction in the section SHALL open its dialog (MNY-8). Changes show in the section at once, like habit entries (DAY-7).

**MNY-29 Turning it off.** Settings → Day SHALL have **Show money in the daily view**, on by default. Off, the section isn't shown.

### 4.3 Money on the timeline

**TIME-10 Money moments.** The timeline (TIME-2) SHALL also show money moments, of four kinds, each with its own filter (TIME-15):

**TIME-11 Large transactions.** Each expense or income at or above the **large** amount SHALL be an item on its date: *"**New laptop** · $1,299 · Electronics"*. The large amount is set in Settings → Money (**Show on the timeline from**, $500 by default, $1 to $1,000,000). Recurring transactions are never large here (their changes are TIME-14's).

**TIME-12 Budget results.** For each **full past month** with budgets (BUD):
- a budget **gone over** is an item on the month: *"Over the **Eating out** budget by $84"*; the total budget is *"Over the total budget by $210"*;
- a budget **back within** after being over the month before: *"Back within the **Eating out** budget"*.

The current month isn't shown until it ends.

**TIME-13 Savings and debt.**
- **Debt paid off:** a debt account (DEBT-1) whose balance reaches zero: *"Paid off **Car loan**"*, on the month it happened;
- **Net worth** passing a multiple of **$10,000** upward for the first time: *"Net worth passed $50,000"*, on the month it happened. Drops aren't shown, and passing the same level again isn't shown again.

Savings goals reached already show as goals (TIME-4).

**TIME-14 Recurring changes.**
- **Started:** a recurring item's first recorded occurrence: *"Started **Gym membership** · $45 a month"*;
- **Stopped:** an item stopped (MNY-16): *"Stopped **Netflix**"*;
- **Amount changed:** an item whose recorded amount had been the same for at least 2 occurrences, then changed to a new amount that stays for at least 2 occurrences (or is the latest): *"**Rent** went from $1,200 to $1,300 a month"*, on the first occurrence at the new amount. Amounts that vary each time (utilities) don't make changes.

**TIME-15 Filters.** The timeline's kinds (TIME-8) SHALL gain **Large transactions**, **Budgets**, **Savings and debt** and **Recurring**, all on by default, kept in the URL like the others. Money moments have no life category. They're shown under *All* and *No category*.

## 5. Changes to earlier requirements

- **SRCH-1 / SRCH-4 / SRCH-9:** search covers money records (MNY-23..26).
- **DAY-1:** the daily view gains the Money section, after Goals (MNY-27).
- **TIME-8:** four more kinds (TIME-15).
- **AI companion, *what changed* questions (V1.4.0):** money moments are timeline items, so they're among the facts for *what changed* questions, like events and milestones.

## 6. Open questions

None blocking. **Recommended options taken by the spec agent** (the user to confirm in review):

- **Large amount $500**, changeable in Settings → Money, travelling with the export like other preferences.
- **Net worth at every $10,000**, upward and first time only, so the timeline isn't crowded by ups and downs.
- **Budget results only for full months**, so a month in progress never shows as over.
- **Amount changes need a stable amount before and after**, so bills that vary every month don't fill the timeline.
- **The Money section after Goals**, before the journal, which stays last with its new-entry box.
- **Life category and tag filters hide money results**, since money has its own categories and no tags until V1.5.2.

## 7. Non-functional requirements

All earlier NFRs still apply. Dataset: NFR-1's plus 5 years of money (3 accounts, 2,000 transactions a year, 15 recurring items, 10 budgets).

- **NFR-61 Search with money.** Search SHALL still return results within SRCH-5 / NFR-1's limit with the money dataset indexed.
- **NFR-62 Daily view with money.** The daily view SHALL still open within NFR-1's limit, and recording a due item from it SHALL update the section within 100 ms (optimistic, like NFR-17).
- **NFR-63 Timeline with money.** The first two timeline years SHALL still show within NFR-35's 500 ms, and an older year within its 200 ms, with the money dataset and all money kinds on.
