# Life DB V1.3.1 — Requirements

> Builds on: [V1.3.0 requirements](../v1.3.0/requirements.md) (MNY) · [V1.7 requirements](../v1.7/requirements.md) (NAV-7) · [V1.5 requirements](../v1.5/requirements.md) (EXP, IMP)
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

V1.3.1 adds **budgets** to Money: monthly limits on spending, so the user can see how much is left this month and where they're overspending.

- A budget can be set on any **expense category** (Groceries $600 a month), and one **total budget** on all other spending.
- Budgets cover **other spending** only. Recurring expenses (rent, subscriptions, MNY-18) are known in advance, so they're shown apart as **committed** money, not counted against budgets.
- A budget can **carry over**: what's left at the end of a month is added to the next month's, and overspending is taken from it.
- Budgets near or over their limit are flagged in Money, by a toast when an expense pushes one over, and in the navigation's badge.

Like V1.3.0, everything is local, in one currency (`$`), in whole cents (NFR-39).

## 2. Scope

### 2.1 In scope

| Area | Requirements |
| --- | --- |
| Budgets and their amounts | BUD-1..4 |
| Spending against a budget | BUD-5..7 |
| Budgets tab and Overview | BUD-8..10 |
| Warnings | BUD-11, BUD-12 |
| Export and import | BUD-13 |
| Updated earlier requirements | MNY-1, NAV-7, EXP-1, IMP-2 (see §5) |

### 2.2 Out of scope

| Item | Status |
| --- | --- |
| Budgets on income categories, on recurring items or on accounts | Not planned |
| Weekly or yearly budgets | Later. Budgets are monthly |
| Budgets set as a percentage of income | Later |
| A different amount per month set ahead (a bigger December) | Later. An amount applies from a month on (BUD-3) |
| Savings goals, debt, net worth | V1.3.2 |
| Budgets in analytics, the timeline or the daily view | Later |
| Notifications outside the app | Not planned for now |

## 3. Glossary

| Term | Meaning |
| --- | --- |
| **Budget** | A monthly spending limit on one expense category (a **category budget**) or on all other spending (the **total budget**) |
| **Other spending** | Expenses not linked to a recurring item (MNY-18). Budgets count only these |
| **Committed** | This month's recurring expenses: those recorded, plus the usual amounts of recurring items still due this month |
| **Carry-over** | What a budget had left at the end of last month (positive) or overspent (negative), added to this month's amount when the budget carries over |
| **Available** | This month's amount plus the carry-over |
| **Left** | Available minus spent. Below zero, the budget is **over** |

## 4. Functional requirements

### 4.1 Budgets

**BUD-1 Category budgets.** The user SHALL be able to set a monthly budget on any live expense category, *Uncategorized* excluded, at most one per category. Income categories can't have budgets.

**BUD-2 Total budget.** The user SHALL be able to set one **total budget**, which counts all other spending of the month, in every category, with or without a budget of its own, and uncategorized. When the category budgets add up to more than the total budget, the Budgets tab says so: *"Your category budgets add up to $2,750, more than your total budget of $2,500."* It's a hint, not an error.

**BUD-3 Amount and month.** A budget has an **amount** (as MNY-6: $0.01 to $999,999,999.99) and applies from a month on, every month, until changed or removed:
- setting or changing a budget asks **from when**: *This month* (the default) or *Next month*;
- a change applies from that month on. Months before it keep the amount they had, so past months show the budgets they really had;
- **Remove budget** stops it from this month or next month on, the same way. Past months keep it;
- setting a budget again later starts it again, without carry-over from before the gap (BUD-6).

**BUD-4 Carry over.** Each budget has a **Carry over** setting (off by default), set from a month on like its amount (BUD-3). When it's on for a month and the budget also existed the month before, that month's available amount is its amount plus what was left last month: plus when underspent, minus when overspent. The carry-over can grow over several months, and can make the available amount zero or less.

### 4.2 Spending against a budget

**BUD-5 Spent.** A category budget's **spent** amount for a month SHALL be the total of that month's other-spending expenses in its category (by transaction date). The total budget's is the month's total other spending. Recurring expenses, incomes and transfers never count. Editing or deleting a transaction, or linking it to a recurring item or not (MNY-19), updates spent amounts.

**BUD-6 Carry-over rule.** For a budget and month M with carry over on in M:
- carry-over(M) = left(M − 1) when the budget existed in M − 1 with carry over on, else 0;
- available(M) = amount(M) + carry-over(M);
- left(M) = available(M) − spent(M).

So a chain starts in the first month carry over is on, and is broken by a month with the budget removed or carry over off. A budget with carry over off has available = amount.

**BUD-7 Status.** Each budget, each month, SHALL have a status from its spent and available amounts:
- **On track:** spent below 80% of available;
- **Near limit:** at least 80% and not over;
- **Over:** spent more than available, or anything spent when available is zero or less. A budget whose available amount is below zero because of carry-over is over even with nothing spent yet.

Statuses are shown as words with a symbol, never by color alone.

### 4.3 Budgets tab and Overview

**BUD-8 Budgets tab.** The Money page SHALL have a **Budgets** tab, after Recurring, with a month picker (‹ December 2026 ›) going back to the first month with a budget and forward to next month. For the chosen month it shows:
- **Committed:** "Income $4,800.00 · recurring $2,180.00 (of which $45.00 still due) · left after recurring $2,620.00". For past months "still due" isn't shown;
- the **total budget**, when set: spent, available (with "including $120.00 carried over" or "including −$80.00 carried over" when not zero), left or "over by", a bar, and the status;
- each **category budget**, in the categories' order, the same way;
- **Not budgeted:** each expense category with other spending that month but no budget, with its spent amount and **Set budget**;
- with no budgets: *"No budgets yet. Set a monthly limit on a category, or on all your spending, to see what's left."* with **Set budget**.

Each budget opens its dialog (BUD-10). Each category name links to the Transactions tab filtered to that month, category and other spending.

**BUD-9 Overview.** When any budget is set, the Overview SHALL show a **Budgets** section after the month's totals: the total budget's line (when set), then the category budgets that are near limit or over, worst first, and *"All other budgets on track"* or *"See all budgets →"*.

**BUD-10 Budget dialog.** **Set budget** and selecting a budget open a dialog with: **For** (*All spending* or an expense category; fixed when editing), **Amount**, **Carry over**, and **Starts** (*This month* or *Next month*), with *Remove budget* when editing. For a month other than the current one, the dialog says which months a change affects: "Applies from January 2027 on."

### 4.4 Warnings

**BUD-11 Toast when a budget goes over.** When saving a transaction makes a budget for that transaction's month go from not over to over, the app SHALL show a toast: *"Dining out is over budget for December by $12.40."* (or *"Your total budget is over…"*). One toast names every budget that went over.

**BUD-12 Badge.** The navigation's *Money* badge SHALL count recurring items due (MNY-17) plus **budgets over** in the current month. Its label names both: "2 recurring items due, 1 budget over". The menu button's badge adds them in, as NAV-7 does (§5).

### 4.5 Export and import

**BUD-13 Budgets in the export.** The JSON export (EXP-1) SHALL include budgets and their amounts by month, deleted ones as tombstones. This is export **format 5**. A budget whose category is deleted is deleted with it.

## 5. Changes to earlier requirements

- **MNY-1 Money page:** the tabs are **Overview, Transactions, Recurring, Budgets, Months**. The Overview gains the Budgets section (BUD-9).
- **MNY-10 Spending categories:** deleting an expense category also deletes its budget, and the confirmation says so: *"…They'll become Uncategorized, and its budget is removed."* Archiving a category keeps its budget; the Budgets tab marks it "(archived)".
- **NAV-7 / MNY-17 Badges:** the count adds budgets over (BUD-12): "Menu, 3 duties left, 2 recurring items due, 1 budget over". Parts with a zero count are left out of the label.
- **EXP-1 JSON export:** format 5 adds `budgets` and `budgetMonths` (BUD-13).
- **IMP-2 Checks:** the app reads formats 1 to 5; older files are upgraded with no budgets.

## 6. Non-functional requirements

All earlier NFRs still apply. The dataset is V1.3.0's Money dataset (NFR-38) plus **40 budgets with 8 years of amount changes**, carry over on for half of them. The 11 default expense categories aren't enough for 40 budgets, so the dataset adds 28 custom expense categories (39 category budgets and the total).

- **NFR-42 Budget speed.** The Budgets tab and the Overview with budgets SHALL show in under **300 ms**. Moving to another month SHALL take under **200 ms**. After a transaction is saved, budgets, the toast check and the badge SHALL update in under **100 ms**. Spent amounts come from one SQL query per range (by category and month), not from loading transactions.
- **NFR-43 Budget rules are pure.** Amount by month, carry-over, available, left, status and committed SHALL come from pure functions in `src/domain/services/` that return plain data (NFR-41), with unit tests for every rule in BUD-3..7.
- **NFR-44 Accessible budgets.** Bars are hidden from assistive technology, with spent, available and left in text. Statuses are words. The month picker and dialog controls are labelled. The pages pass axe.
