# Life DB V1.3.2 — Requirements

> Builds on: [V1.3.0 requirements](../v1.3.0/requirements.md) (MNY) · [V1.3.1 requirements](../v1.3.1/requirements.md) (BUD) · [V1 requirements](../v1/requirements.md) (GOAL) · [V2.2 requirements](../v2.2/requirements.md) (GOAL-8, PACE)
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

V1.3.2 completes Money with **savings, debt and net worth**:

- **Savings goals** are ordinary Life DB goals whose progress is the balance of accounts the user picks: "Emergency fund, $10,000 by Dec 2027" follows the savings account by itself, with V2.2's pace, estimated finish and verdict.
- **Debt:** loan and mortgage accounts join credit cards as debts. A debt can have an interest rate and a monthly payment, and shows when it will be paid off, the interest it will cost, and how both change with a bigger payment.
- **Net worth:** what the accounts add up to, debts taken off, today and month by month.
- **Recurring transfers:** recurring items can also be transfers, such as $500 a month to savings or the loan payment, recorded or skipped like other due items.

Net worth comes from accounts only; there are no hand-valued assets (a house, a car). Everything stays local, in `$`, in whole cents (NFR-39).

## 2. Scope

### 2.1 In scope

| Area | Requirements |
| --- | --- |
| Recurring transfers | MNY-20, MNY-21 |
| Savings goals | SAV-1..4 |
| Debt | DEBT-1..5 |
| Net worth | NET-1..3 |
| Export and import | MNY-22 |
| Updated earlier requirements | MNY-1, MNY-3, MNY-5, MNY-15..17, GOAL-4, EXP-1, IMP-2 (see §5) |

### 2.2 Out of scope

| Item | Status |
| --- | --- |
| Assets valued by hand (house, car, investments) | Not planned for now (decided with the user). Net worth is accounts only |
| Payoff strategies across debts (snowball, avalanche) | Later |
| Interest charged automatically | Not planned. Interest is recorded like any expense; estimates use the rate |
| Savings goals as Money-only goals, or with contributions logged by hand | Not planned (decided with the user) |
| A goal to pay off a debt | Later. Debts have their own payoff estimates (DEBT-3) |
| Investment returns, inflation | Not planned |

## 3. Glossary

| Term | Meaning |
| --- | --- |
| **Debt account** | A credit card, loan or mortgage. Its balance is below zero when money is owed |
| **APR** | The yearly interest rate on a debt, as a percentage (23.99%). Interest is estimated monthly at APR ÷ 12 |
| **Monthly payment** | What the user pays into a debt each month, for estimates |
| **Payoff date** | The month a debt would reach zero with its monthly payment, at its APR, with no new spending on it |
| **Asset account** | Cash, checking or savings |
| **Net worth** | The total of all accounts' balances: assets minus what's owed |
| **Savings goal** | A goal whose progress is the balance of one or more asset accounts (SAV-1) |

## 4. Functional requirements

### 4.1 Recurring transfers

**MNY-20 Recurring transfers.** A recurring item's type SHALL be expense, income or **transfer**. A transfer item has a **from** and a different **to** account, and no category. Its schedule, due dates, Record and Skip work as MNY-15..17; recording one creates a transfer linked to it.

**MNY-21 Transfers are not spending.** Recurring transfers SHALL never count as recurring expenses, other spending or income (MNY-18, BUD-5), and aren't part of *committed* (BUD-8). The Recurring tab lists them in their own **Transfers** table, with "**Recurring transfers: about $500 a month**" under the expense and income lines.

### 4.2 Savings goals

**SAV-1 Account balance progress.** A goal's progress mode SHALL be able to be **account balance** (besides milestones, manual and numeric, GOAL-4): the user picks one or more live asset accounts and a **target amount** in `$`. The goal's current amount is the sum of those accounts' balances, today, never entered by hand. One account can serve several goals.

**SAV-2 On the goal page.** An account-balance goal SHALL show "$6,240.00 of $10,000.00", its progress bar, and its linked accounts, each linking to its account page. V2.2's pace, estimated finish and verdict apply (PACE-1..4, PACE-6), using the accounts' balance over time (SAV-3).

**SAV-3 Balance over time.** For pace and its chart, the goal's amount on each past day SHALL be the linked accounts' balances at the end of that day, computed from their transactions. Nothing is stored for this: GOAL-8's progress history isn't recorded for account-balance goals, and editing a past transaction changes the goal's history.

**SAV-4 In Money.** The Money Overview SHALL show a **Savings goals** section when there are active account-balance goals: each goal's title (linking to it), amount of target, and verdict. An account's page lists the goals it counts toward.

### 4.3 Debt

**DEBT-1 Debt kinds.** Account kinds SHALL be cash, checking, savings, credit card, **loan** and **mortgage**. Loans and mortgages ask for the **amount owed** as their starting balance, as credit cards do, and show "**$184,200.00 owed**".

**DEBT-2 Rate and payment.** A debt account SHALL have an optional **APR** (0 to 99.99%, up to 2 decimals) and an optional **monthly payment** (as MNY-6). When the payment is empty and recurring transfers go into the account, the estimate uses their monthly amount (MNY-16's monthly equivalent), and says so: "using your recurring transfer of $450.00".

**DEBT-3 Payoff estimate.** For a debt with money owed, an APR (0 counts) and a payment, its account page SHALL show:
- the **payoff date** (a month): "Paid off by **March 2031**";
- the **total interest** until then: "about **$3,412.00** in interest";
- when the payment doesn't cover the first month's interest: *"This payment doesn't cover the interest. Pay more than $120.00 a month to pay it off."*; when it takes more than 50 years: *"More than 50 years at this payment."*

Without an APR or a payment, the page says which is missing, with a link to edit the account. Estimates start from today's balance and assume no new spending on the debt.

**DEBT-4 Pay more.** Under the estimate, **Pay more each month** takes an extra amount and shows the new payoff date, how many months sooner, and the interest saved: "Paid off by **August 2029**, 19 months sooner, saving about **$1,104.00** in interest." It changes nothing saved.

**DEBT-5 Debts list.** The Net worth tab (NET-2) SHALL list, under a **Paying off** heading (so it doesn't repeat the *Debts* group of accounts), the debts with money owed, largest first, each with what's owed, APR, payment, payoff date, and a link to its account page, then the **total owed** and "**Debt-free by** <the latest payoff date>" when every debt has an estimate.

### 4.4 Net worth

**NET-1 Net worth now.** Net worth SHALL be the sum of every account's balance (MNY-4), archived accounts included, debt accounts counting as negative when owed. The Overview's accounts total (MNY-4) is labelled **Net worth** and shows it.

**NET-2 Net worth tab.** The Money page SHALL have a **Net worth** tab, after Budgets, with:
- "**Net worth $48,210.00** · assets $72,400.00 · owed $24,190.00";
- the change this month and over the last 12 months: "+$1,240.00 this month · +$9,880.00 in 12 months";
- a chart of net worth at the end of each month (NET-3), for the last 12 months or all time, with *Show as table*;
- the accounts grouped under **Assets** and **Debts**, each with its balance;
- the debts list (DEBT-5).

**NET-3 Net worth by month.** Net worth at the end of a month SHALL be the sum, over accounts whose starting date is on or before that month's end, of each account's balance on that day (MNY-4 rule, counting transactions up to that day). The current month's point is today's net worth. Months before the first account's starting date aren't shown.

### 4.5 Export and import

**MNY-22 Export format 6.** The JSON export SHALL carry the new account kinds, APR and monthly payment, recurring transfers (their to account), and savings goals' linked accounts. This is export **format 6**; older files upgrade with none of these.

## 5. Changes to earlier requirements

- **MNY-1 Money page:** the tabs are **Overview, Transactions, Recurring, Budgets, Net worth, Months**. The Overview gains *Savings goals* (SAV-4), and its accounts total becomes *Net worth* (NET-1).
- **MNY-3 Accounts:** kinds add loan and mortgage (DEBT-1); debt accounts have APR and monthly payment (DEBT-2).
- **MNY-5 Archive and delete:** an account counted by a savings goal can't be deleted, and archiving it asks first: *"Emergency fund counts this account. Archive it anyway? The goal keeps counting its balance."*
- **MNY-15..17 Recurring items:** the type can be transfer (MNY-20). The Due list shows a transfer as "**Savings** · $500.00 · Checking → Savings · due Jan 1".
- **GOAL-4 Progress:** adds the account-balance mode (SAV-1). Switching a goal to or from it keeps its other data; its numeric history (GOAL-8) is kept for if it's switched back.
- **EXP-1 / IMP-2:** format 6 (MNY-22); the app reads formats 1 to 6.

## 6. Non-functional requirements

All earlier NFRs still apply, with V1.3.1's dataset plus **3 loans, 5 savings goals over 4 accounts and 10 recurring transfers**.

- **NFR-45 Net worth and debt speed.** The Net worth tab SHALL show in under **300 ms** with all time chosen. A payoff estimate and *Pay more* SHALL update in under **50 ms**. An account-balance goal's page, pace included, SHALL show in under **300 ms**.
- **NFR-46 Pure money rules.** Payoff estimates, net worth by month and account-balance series SHALL be pure functions in `src/domain/services/` returning plain data (NFR-41), with unit tests, in whole cents.
- **NFR-47 Safe table changes.** The migration rebuilds tables whose CHECK constraints change (accounts, recurring items, transactions). It SHALL keep every row and every reference, and leave the database at schema 7 if anything fails (DIST-3).
