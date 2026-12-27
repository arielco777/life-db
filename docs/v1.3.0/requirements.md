# Life DB V1.3.0 — Requirements

> Builds on: [V1 requirements](../v1/requirements.md) (SET, UI, DIST) · [V1.5 requirements](../v1.5/requirements.md) (EXP, IMP) · [V2.0.1 requirements](../v2.0.1/requirements.md) (NAV-9) · [V1.2.5 requirements](../v1.2.5/requirements.md) (SAVE)
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

V1.3.0 starts **Money**, the roadmap stage planned for 1.3.x. It covers the basics everything else in Money builds on:

- **accounts** (cash, checking, savings, credit card) with their balances;
- **transactions**, entered by hand: money spent, money received, and transfers between accounts;
- **recurring items**: rent, subscriptions, a salary — things that repeat on a schedule. When one is due, the app asks before recording it;
- **income and expenses**: what came in and went out each month, by spending category, with **recurring expenses kept apart from other spending**.

Money is written from scratch for Life DB. It is local like everything else (NFR-2), uses **one currency, shown as `$`**, and has no exchange rates. Amounts are kept as whole cents, so totals are always exact (NFR-39).

The rest of Money ships later in 1.3.x, each part in its own spec:

| Version | Planned contents |
| --- | --- |
| **V1.3.0** (this spec) | Accounts, transactions, recurring items, income and expenses |
| V1.3.1 | Budgets |
| V1.3.2 | Savings, debt, net worth |

## 2. Scope

### 2.1 In scope

| Area | Requirements |
| --- | --- |
| The Money page and navigation | MNY-1, MNY-2 |
| Accounts | MNY-3..5 |
| Transactions | MNY-6..9 |
| Spending categories | MNY-10 |
| Income and expenses | MNY-11, MNY-12 |
| Export and import | MNY-13, MNY-14 |
| Recurring items | MNY-15..19 |
| Updated earlier requirements | NAV-7, NAV-9, EXP-1, IMP-2 (see §5) |

### 2.2 Out of scope

| Item | Status |
| --- | --- |
| Budgets | V1.3.1 |
| Savings goals, debt payoff, net worth | V1.3.2. V1.3.0 shows each account's balance, and the total of all of them, but no net worth over time |
| Several currencies, exchange rates, a currency setting | Not planned for now. Everything is in `$` |
| Bank statement import (CSV, OFX), bank connections | Not planned for now. Entry is by hand |
| Recording recurring items automatically | Not planned for now. A due item waits for the user to record or skip it (MNY-17) |
| Schedules other than every week, month or year (every 2 weeks, every 3 months…) | Later |
| Recurring transfers (a monthly move to savings) | Later. Recurring items are expenses or incomes |
| Reminders outside the app (notifications) | Not planned for now |
| Splitting one transaction across categories | Later |
| Money in search, the daily view, the monthly view, the timeline and analytics | Later. Money has its own pages in V1.3.0 |
| Tags on transactions | Later |
| Receipts and attachments | Not planned |
| Investments (holdings, prices) | Not planned |

## 3. Glossary

| Term | Meaning |
| --- | --- |
| **Account** | Somewhere money is kept or owed: cash, a checking or savings account, a credit card |
| **Starting balance** | How much an account held (or owed, for a credit card) on the day it was added to Life DB |
| **Balance** | The starting balance plus everything since: income in, expenses out, transfers in and out |
| **Transaction** | One movement of money on a date: an **expense**, an **income**, or a **transfer** between two of the user's accounts |
| **Spending category** | What a transaction was for (Groceries, Rent, Salary…). These are separate from the life categories (CAT-1), which describe habits, goals and events |
| **Net** | A month's income minus its expenses. Transfers don't count: the money stays the user's |
| **Recurring item** | An expense or income that repeats on a schedule (every week, month or year), with its usual amount: *Rent, $1,650, monthly on the 1st* |
| **Due** | A recurring item is due on each date its schedule gives, until that occurrence is recorded or skipped |
| **Recurring expense** | An expense recorded from a recurring item, or linked to one. Every other expense is **other spending** |

## 4. Functional requirements

### 4.1 The page

**MNY-1 Money page.** The app SHALL have a **Money** page (`/money`) with four tabs, kept in the URL (`?tab=`):
- **Overview** (the default): what's due (MNY-17), the accounts with their balances and the total, this month's income and expenses (recurring and other, MNY-18) and net, and the latest 10 transactions;
- **Transactions:** every transaction (MNY-9);
- **Recurring:** the recurring items (MNY-15, MNY-16);
- **Months:** income and expenses by month and by category (MNY-11, MNY-12).

An **Add transaction** button is on every tab. With no accounts yet, the page shows: *"Add an account to start tracking money: cash, a bank account or a credit card."* with an **Add account** button.

**MNY-2 Navigation.** The navigation SHALL have a **Money** group with one item, **Money** (`$`), between *Write* and *Review*, in the sidebar and the drawer alike (NAV-9).

### 4.2 Accounts

**MNY-3 Accounts.** The user SHALL be able to add, edit, archive and delete accounts. An account has:
- a **name** (1–80 characters, unique among live accounts, case ignored);
- a **kind**: cash, checking, savings or credit card;
- a **starting balance** and the **date** it applies from (default: today). For a credit card, the form asks for the **amount owed** instead, and it is kept as a negative balance;
- an optional **note** (up to 1,000 characters).

Accounts are listed in an order the user can change (move up and down, as categories are).

**MNY-4 Balance.** Each account's balance SHALL be its starting balance, plus incomes and transfers into it, minus expenses and transfers out of it, over transactions dated on or after the starting date. The Overview shows each live account's balance and the **total** of all of them. A credit card shows what's owed: "**$1,240.50 owed**". A balance below zero on any other kind shows as "−$80.00". Amounts are never told apart by color alone.

**MNY-5 Archive and delete.**
- **Archive** hides an account from the Overview, the total and the account pickers; its transactions stay and still count in month totals. Archived accounts are listed under *Archived* on the Overview, folded, and can be restored.
- **Delete** is only for an account no transaction or recurring item uses: *"Delete this account? This can't be undone."* Otherwise it can be archived instead. The button says why it's disabled.

An account's page (`/money/accounts/:id`) shows its balance, its details with **Edit**, and its transactions with a running balance, newest first.

### 4.3 Transactions

**MNY-6 A transaction.** A transaction SHALL have:
- a **type**: expense, income or transfer;
- an **amount**: more than $0.00 and at most $999,999,999.99, entered with up to 2 decimals (`12`, `12.5`, `$1,200.00` are all accepted);
- a **date**: the logical date (SET-4), today by default, never after today;
- an **account**; a transfer has a **from** account and a different **to** account;
- a **spending category** for expenses and incomes (optional: none means *Uncategorized*). Transfers have none;
- an optional **description** (up to 200 characters), such as the shop or payer: "Trader Joe's";
- an optional **note** (up to 1,000 characters);
- an optional **recurring item** it belongs to, for expenses and incomes (MNY-18). It is set when recorded from a due item (MNY-17), and can be set or cleared by hand, so a bill entered the usual way still counts as recurring.

**MNY-7 Adding.** *Add transaction* SHALL open a form (a dialog) with the type first, then amount, date, account, category, description, note and recurring item. It remembers the last account and type used, so repeat entries take few keystrokes. **Save** keeps the transaction and closes; **Save and add another** keeps it and clears amount, description and note for the next. `Enter` in the amount field saves. The first field is focused when it opens.

**MNY-8 Editing and deleting.** Selecting a transaction SHALL open the same form to edit it, with **Delete**, which asks first: *"Delete this transaction? This can't be undone."* Balances and totals update as soon as a change is saved. Writes to the same transaction apply in the order they were made, and the screen shows what the database saved (SAVE-2..4).

**MNY-9 Transactions list.** The Transactions tab SHALL list transactions newest first, under a heading per month, each with its date, description (or the category's name when it has none), a *Recurring* marker when linked to a recurring item, category, account (*From → To* for transfers) and signed amount: "−$54.20" for an expense, "+$2,400.00" for an income, "$300.00" with *Transfer* for a transfer. Filters, kept in the URL:
- **Month:** All (the default) or a month;
- **Account:** All or one account, archived ones included;
- **Type:** All, Expenses, Incomes, Transfers;
- **Spending:** All, Recurring, Other (expenses and incomes linked to a recurring item, or not; transfers only under All);
- **Category:** All, one category, or *Uncategorized*. Archived categories that transactions use are listed under *Archived*, as CAT-5 does;
- **Text:** matches description and note, case ignored.

It loads 100 at a time, with *Show more*. With nothing to show: *"No transactions yet."*; with filters that leave nothing: *"Nothing matches these filters."*

### 4.4 Spending categories

**MNY-10 Spending categories.** The app SHALL come with these spending categories, each for expenses or for incomes:
- expenses: Groceries, Dining out, Housing, Utilities, Transport, Health, Shopping, Entertainment, Travel, Gifts, Other;
- incomes: Salary, Other income.

The user SHALL be able to add, rename, reorder, archive and delete them (from *Manage categories* on the Months tab). Names are 1–60 characters and unique per kind, case ignored. A transaction's category picker lists the live categories of its type. **Deleting** a category with transactions asks first (*"12 transactions use Dining out. They'll become Uncategorized."*), then leaves them uncategorized. **Archiving** keeps it on its transactions but hides it from the picker.

### 4.5 Income and expenses

**MNY-11 Months.** The Months tab SHALL show, for the **last 12 months** including the current one, newest first, each month's **income**, **expenses** split into **recurring** and **other** (MNY-18), and **net**, with the net signed ("+$420.00", "−$130.00"). Selecting a month shows its breakdown (MNY-12). Months before the first transaction aren't shown. Transfers aren't counted (glossary, *Net*).

**MNY-12 Month breakdown.** For the selected month (the current one by default), the Months tab SHALL show first **recurring expenses** by recurring item and **other spending** as one total, then expenses by category, largest first, each with its amount, its share of the month's expenses as a percentage, and a bar; then incomes by category the same way. *Uncategorized* is listed like a category. Selecting a category opens the Transactions tab filtered to that month and category. The bars are drawn as a bar chart with a text equivalent: each row's amount and percentage are in text (NFR-40).

### 4.6 Export and import

**MNY-13 Money in the JSON export.** The JSON export (EXP-1) SHALL include accounts, spending categories, recurring items and transactions, deleted ones as tombstones, so moving to a new computer keeps Money. This is export **format 4** (§5).

**MNY-14 Transactions as CSV.** The export section SHALL offer **Transactions (CSV)**: one row per transaction, with date, type, amount (a plain number with 2 decimals, negative for expenses), account, to account (transfers), category, description and note, for the chosen date range. A `recurring` column holds the recurring item's name, or is empty. It uses EXP-2's quoting and formula guarding, and EXP-8's warning that the file isn't encrypted.


### 4.7 Recurring items

**MNY-15 Recurring items.** The user SHALL be able to add, edit, stop and delete recurring items on the Recurring tab. A recurring item has:
- a **name** (1–80 characters), such as "Rent" or "Netflix";
- a **type**: expense or income;
- a **usual amount** (as MNY-6), which can be changed each time it's recorded;
- an **account** and an optional **spending category** of its type;
- a **schedule**: every **week**, **month** or **year**, from a **first date**. Monthly items fall on the first date's day of the month, or the month's last day when it's shorter (the 31st → Feb 28); yearly items on the same day and month (Feb 29 → Feb 28);
- an optional **note**.

The first date may be in the past, today or the future. A new item's **next due date** is its first occurrence on or after today; the user can change it to another occurrence, for example next month's when this month's is already entered. Changing the schedule or first date of an item moves its next due date to the first occurrence on or after today.

**MNY-16 Recurring tab.** The Recurring tab SHALL list live items, expenses first then incomes, each with its name, amount, schedule in words ("Monthly on the 1st", "Weekly on Mondays", "Yearly on Mar 14"), account, category and **next due date**. Above the list: "**Recurring expenses: about $2,310 a month**", the sum of live expense items as a monthly amount (weekly × 52 ÷ 12, yearly ÷ 12, rounded to the dollar), and the same for incomes when there are any.
- **Stop** ends an item: it's no longer due and moves under *Stopped*, folded, where it can be resumed (its next due date is then the first occurrence on or after today).
- **Delete** asks first (*"Delete Rent? Its 14 recorded transactions are kept and still count as recurring."*). Transactions recorded from it keep their link and show the item's name as it was.
- With no items: *"No recurring items yet. Add rent, bills and subscriptions to see them apart from other spending."*

**MNY-17 Due items.** An item is **due** on each occurrence of its schedule, oldest first, until that occurrence is recorded or skipped. The Overview SHALL show a **Due** list, above the accounts, with:
- items due **today or earlier**: "**Rent** · $1,650.00 · due Dec 1", with **Record** and **Skip**. An item with several missed occurrences shows the oldest, with "+2 more due";
- items due in the **next 7 days**, under *Coming up*, with **Record** (for paying early) but no Skip.

**Record** opens the transaction dialog filled in from the item (type, usual amount, account, category, its name as the description, linked to the item), dated the due date, or today when the due date is still ahead (paying early). The user can change anything, the amount most often, before saving. Saving moves the item to its next occurrence. **Skip** moves it to its next occurrence without a transaction, with a toast that says which occurrence was skipped. Nothing is recorded without the user saving it. When nothing is due in the next 7 days, the Due list is hidden. The navigation's *Money* item shows how many items are due today or earlier as a badge, as Duties does (DUTY-12), labelled for assistive technology ("2 recurring items due").

**MNY-18 Recurring and other spending.** An expense linked to a recurring item is a **recurring expense**; every other expense is **other spending**. Wherever the app shows a period's expenses (the Overview's month, the Months tab), it SHALL show the two apart as well as their total: "Expenses −$3,115.42 · recurring $2,180.00 · other $935.42". Incomes linked to an item are marked *Recurring* in lists but not split in totals.

**MNY-19 Linking by hand.** In the transaction dialog, **Recurring item** lists the live items of the transaction's type (and the one it's linked to, if stopped or deleted). Linking or unlinking by hand changes only how the transaction counts (MNY-18); it doesn't move any item's due date.

## 5. Changes to earlier requirements

- **NAV-9 Navigation groups:** *Days*, *Plan*, *Write*, **Money** (*Money*), *Review*, in the sidebar and the drawer alike (MNY-2).
- **NAV-7 Badge on the menu button:** the count is duties left plus recurring items due (MNY-17), and the label names both: "Menu, 3 duties left, 2 recurring items due".
- **EXP-1 JSON export:** export format 4 adds `accounts`, `moneyCategories`, `recurringItems` and `transactions` (MNY-13).
- **IMP-2 Checks:** the app reads formats 1 to 4. Older files are upgraded with empty Money tables. A format 4 file opened by an older app is rejected as "made by a newer version of Life DB", as today.

## 6. Non-functional requirements

All earlier NFRs still apply. The Money dataset is **10 accounts, 40 spending categories, 30 recurring items and 20,000 transactions over 8 years** (about 7 a day), on top of the NFR-1 dataset.

- **NFR-38 Money speed.** The Overview and the Months tab SHALL show in under **300 ms**, due items included. The first 100 transactions of the Transactions tab SHALL show in under **300 ms**, and a filter change in under **200 ms**. After a transaction is saved, balances and totals SHALL update in under **100 ms**. Balances and totals are computed by SQL, not by loading every transaction.
- **NFR-39 Exact amounts.** Amounts SHALL be stored and added as whole cents (integers), never as floating-point dollars. Parsing and formatting are pure functions with unit tests, including `0.1 + 0.2`-style sums and the largest amount.
- **NFR-40 Accessible money.** Every form control has a label. Signed amounts carry a sign or a word (*owed*, *Transfer*), never color alone. The month breakdown's bars have their numbers in text. The pages pass axe.
- **NFR-41 Facts for later.** Balances, month totals, category totals, recurring/other splits and due dates SHALL come from functions that return plain data (as NFR-23 says), so budgets (V1.3.1, which will budget recurring expenses and other spending apart), net worth (V1.3.2) and the AI companion (1.4.x) can reuse them.
