# Life DB V1.3.0 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V1 design](../v1/design.md) (layers, repositories, IDs, soft deletes, logical dates) · [V1.5 design](../v1.5/design.md) §2.1 (export format) · [V2.2 design](../v2.2/design.md) §2.4 (the last format upgrade)

## 1. Overview

```text
/money                MoneyPage      tabs: Overview · Transactions · Recurring · Months   (?tab=, filters in the URL)
/money/accounts/:id   AccountPage    balance, details, transactions with running balance
  TransactionDialog · AccountDialog · RecurringDialog · MoneyCategoriesDialog · DueList
        │
  src/features/money/   hooks (TanStack Query) · moneyText.ts (sentences, signed amounts)
        │
  src/domain/services/money.ts   (pure, NFR-39, NFR-41)
    parseAmount · formatAmount · signedCents · balanceOf · monthTotals · categoryTotals
  src/domain/services/recurring.ts   (pure)
    occurrence(n) · nextOnOrAfter · dueOccurrences · monthlyEquivalent · scheduleText
        │
  repositories: accounts · moneyCategories · recurringItems · transactions
    balances(), monthTotals(), categoryTotals(), list(filters, page)   ← SQL SUM / GROUP BY (NFR-38)
        │
  migration 0006_money.sql (schema version 6) · export format 4
```

No Rust change: the tables live in the same SQLite database, behind the same driver.

## 2. Data

### 2.1 Schema (migration `0006_money.sql`)

```sql
-- Money (V1.3.0, design §2.1). One currency ($). Amounts are whole cents (NFR-39).

CREATE TABLE accounts (
  id                    TEXT PRIMARY KEY,          -- UUID v7, newId()
  name                  TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  kind                  TEXT NOT NULL CHECK (kind IN ('cash','checking','savings','credit_card')),
  opening_balance_cents INTEGER NOT NULL,          -- signed; a credit card's debt is negative
  opening_date          TEXT NOT NULL,             -- logical date the balance applies from
  note                  TEXT,
  sort_order            INTEGER NOT NULL DEFAULT 0,
  archived_at           TEXT,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  deleted_at            TEXT
);
CREATE UNIQUE INDEX ux_accounts_name ON accounts(name COLLATE NOCASE) WHERE deleted_at IS NULL;

CREATE TABLE money_categories (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  kind        TEXT NOT NULL CHECK (kind IN ('expense','income')),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_default  INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  archived_at TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE UNIQUE INDEX ux_money_categories_name ON money_categories(kind, name COLLATE NOCASE)
  WHERE deleted_at IS NULL;

CREATE TABLE recurring_items (
  id            TEXT PRIMARY KEY,                  -- UUID v7, newId()
  name          TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  type          TEXT NOT NULL CHECK (type IN ('expense','income')),
  amount_cents  INTEGER NOT NULL CHECK (amount_cents BETWEEN 1 AND 99999999999),  -- usual amount
  account_id    TEXT NOT NULL REFERENCES accounts(id),
  category_id   TEXT REFERENCES money_categories(id),
  frequency     TEXT NOT NULL CHECK (frequency IN ('weekly','monthly','yearly')),
  first_date    TEXT NOT NULL,                     -- anchor: occurrence 0
  next_due      TEXT NOT NULL,                     -- the oldest occurrence not yet recorded or skipped
  note          TEXT,
  stopped_at    TEXT,                              -- MNY-16 Stop; NULL = live
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT
);
CREATE INDEX ix_recurring_due ON recurring_items(next_due)
  WHERE deleted_at IS NULL AND stopped_at IS NULL;

CREATE TABLE transactions (
  id            TEXT PRIMARY KEY,                  -- UUID v7, newId()
  type          TEXT NOT NULL CHECK (type IN ('expense','income','transfer')),
  amount_cents  INTEGER NOT NULL CHECK (amount_cents BETWEEN 1 AND 99999999999),
  date          TEXT NOT NULL,                     -- logical date (SET-4), never after today
  account_id    TEXT NOT NULL REFERENCES accounts(id),   -- expense/income: the account; transfer: from
  to_account_id TEXT REFERENCES accounts(id),            -- transfer only
  category_id   TEXT REFERENCES money_categories(id),    -- expense/income only; NULL = Uncategorized
  recurring_id  TEXT REFERENCES recurring_items(id),     -- expense/income only; MNY-18 (kept if the item is deleted)
  description   TEXT CHECK (description IS NULL OR length(description) <= 200),
  note          TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT,
  CHECK ((type = 'transfer') = (to_account_id IS NOT NULL)),
  CHECK (to_account_id IS NULL OR to_account_id <> account_id),
  CHECK (type <> 'transfer' OR (category_id IS NULL AND recurring_id IS NULL))
);
CREATE INDEX ix_transactions_date ON transactions(date DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX ix_transactions_account ON transactions(account_id, date) WHERE deleted_at IS NULL;
CREATE INDEX ix_transactions_to_account ON transactions(to_account_id, date)
  WHERE deleted_at IS NULL AND to_account_id IS NOT NULL;
CREATE INDEX ix_transactions_category ON transactions(category_id, date) WHERE deleted_at IS NULL;
CREATE INDEX ix_transactions_recurring ON transactions(recurring_id, date)
  WHERE deleted_at IS NULL AND recurring_id IS NOT NULL;
```

- The migration also **seeds the default spending categories** (MNY-10) with fixed IDs, as `0002_seed_categories.sql` does, so every install shares them (FC-5) and merges don't duplicate them. The IDs are `DEFAULT_MONEY_CATEGORY_IDS` in `src/domain/ids.ts` (`0190a6e0-0000-7000-8001-0000000000NN`, NN = 01..13 in MNY-10's order).
- Notes are capped at 1,000 characters by the domain schema (zod), like other notes, not by SQL.
- **Upgrades:** the pre-migration backup (NFR-3, DIST-3) runs as for every migration. `tests/migrations.test.ts` gets a 5 → 6 case: existing data unchanged, the four tables present, 13 categories seeded.

### 2.2 Types (`src/domain/types.ts`)

```ts
type Cents = number;   // an integer; never a float of dollars (NFR-39)
type AccountKind = 'cash' | 'checking' | 'savings' | 'credit_card';
type TransactionType = 'expense' | 'income' | 'transfer';
type MoneyCategoryKind = 'expense' | 'income';

interface Account { id; name; kind: AccountKind; openingBalanceCents: Cents; openingDate: ISODate;
  note?: string; sortOrder: number; archivedAt?: string; createdAt; updatedAt }
interface MoneyCategory { id; name; kind: MoneyCategoryKind; sortOrder: number; isDefault: boolean;
  archivedAt?: string; createdAt; updatedAt }
type Frequency = 'weekly' | 'monthly' | 'yearly';
interface RecurringItem { id; name; type: MoneyCategoryKind; amountCents: Cents; accountId: UUID;
  categoryId?: UUID; frequency: Frequency; firstDate: ISODate; nextDue: ISODate; note?: string;
  stoppedAt?: string; sortOrder: number; createdAt; updatedAt;
  deletedAt?: string }   // only set by list({ includeDeleted }), for names on old links
interface Transaction { id; type: TransactionType; amountCents: Cents; date: ISODate;
  accountId: UUID; toAccountId?: UUID; categoryId?: UUID; recurringId?: UUID;
  description?: string; note?: string; createdAt; updatedAt }
```

Zod schemas in `src/domain/schemas.ts` validate inputs: `amountCents` an integer in 1..99,999,999,999; `date ≤ today` (logical); transfer ⇔ `toAccountId`, different from `accountId`; a category and a recurring item only on expense and income, each of the same kind as the type.

### 2.3 Repositories (`src/domain/repositories.ts`, `src/data/sqlite/repositories/`)

```ts
interface AccountRepository {
  list(opts?: { includeArchived?: boolean }): Promise<Account[]>;
  get(id: UUID): Promise<Account | null>;
  create(input: AccountInput): Promise<Account>;
  update(id: UUID, patch: Partial<AccountInput>): Promise<Account>;
  reorder(ids: UUID[]): Promise<void>;
  archive(id: UUID): Promise<void>;  restore(id: UUID): Promise<void>;
  usage(id: UUID): Promise<number>;  // transactions on either side plus live recurring items
  remove(id: UUID): Promise<void>;   // throws AccountInUseError when usage > 0 (MNY-5)
  /** MNY-4: every account's balance (archived included), one query. */
  balances(): Promise<Map<UUID, Cents>>;
}

interface MoneyCategoryRepository {
  list(opts?: { includeArchived?: boolean }): Promise<MoneyCategory[]>;
  create; rename(id: UUID, name: string); reorder; archive; restore;   // the name is the only field that changes
  usage(id: UUID): Promise<number>;                     // live transactions using it
  remove(id: UUID): Promise<void>;                      // clears category_id on its transactions, same SQL transaction
}

interface RecurringItemRepository {
  list(opts?: { includeStopped?: boolean; includeDeleted?: boolean }): Promise<RecurringItem[]>;  // deleted: names for old links
  get(id: UUID): Promise<RecurringItem | null>;
  create(input: RecurringInput): Promise<RecurringItem>;      // next_due = nextOnOrAfter(first_date, today)… see §3.1
  update(id: UUID, patch: Partial<RecurringInput>): Promise<RecurringItem>;
  reorder(ids: UUID[]): Promise<void>;
  stop(id: UUID): Promise<void>;  resume(id: UUID, today: ISODate): Promise<void>;
  remove(id: UUID): Promise<void>;                            // soft delete; transactions keep recurring_id
  usage(id: UUID): Promise<number>;
  /** MNY-17: record an occurrence: insert the transaction and advance next_due, one SQL transaction. */
  record(id: UUID, occurrence: ISODate, tx: TransactionInput): Promise<Transaction>;
  /** MNY-17: skip the occurrence `next_due` (refused if next_due changed meanwhile). */
  skip(id: UUID, occurrence: ISODate): Promise<void>;
}

interface TransactionRepository {
  list(filters: TransactionFilters, page: { limit: number; offset: number }): Promise<{ rows: Transaction[]; total: number }>;
  get(id: UUID): Promise<Transaction | null>;
  create(input: TransactionInput): Promise<Transaction>;
  update(id: UUID, patch: Partial<TransactionInput>): Promise<Transaction>;
  remove(id: UUID): Promise<void>;
  /** MNY-11, MNY-18: income, recurring-expense and other-expense totals per month, from `from` to `to`. Transfers excluded. */
  monthTotals(from: ISOMonth, to: ISOMonth): Promise<MonthTotal[]>;
  /** MNY-12: totals per (kind, category) for one month; category null = Uncategorized. */
  categoryTotals(month: ISOMonth): Promise<CategoryTotal[]>;
  /** MNY-12: one month's recurring expenses per recurring item. */
  recurringTotals(month: ISOMonth): Promise<{ recurringId: UUID; cents: Cents }[]>;
  /** For an account page: its transactions with the running balance after each, newest first. */
  forAccount(accountId: UUID, page): Promise<{ rows: (Transaction & { balanceAfter: Cents })[]; total: number }>;
  firstDate(): Promise<ISODate | null>;
}

type TransactionFilters = { month?: ISOMonth; accountId?: UUID; type?: TransactionType;
  categoryId?: UUID | 'none'; spending?: 'recurring' | 'other'; text?: string };
```

- **Balances** (MNY-4) are one `GROUP BY` over the three indexed sides: `+amount` for incomes into `account_id` and transfers into `to_account_id`, `−amount` for expenses and transfers out of `account_id`, only where `date ≥ opening_date`, added to `opening_balance_cents`. No balance is stored.
- **Running balance** on an account page: a window function (`SUM(...) OVER (ORDER BY date, id)`) over the account's transactions, then sorted newest first and paged.
- **Text filter**: `description LIKE ? OR note LIKE ?` with `%…%` and `ESCAPE`, case ignored (`COLLATE NOCASE`). No FTS in V1.3.0: 20,000 short rows scan well under NFR-38's 200 ms.
- **Account filter** matches a transfer on either side. **Spending filter** is `recurring_id IS [NOT] NULL` and excludes transfers.
- **Archived accounts and categories on an item:** the item keeps them. Record mode shows them in the pickers labelled "(archived)", as CAT-5 does, so recording still works; the user can pick another.
- **Record and skip are guarded:** `record` and `skip` take the occurrence the user saw, and update with `WHERE id = ? AND next_due = ?`. If no row changes (the item was recorded or skipped in another view), the call throws `StaleOccurrenceError` and nothing is written, so an occurrence is never recorded twice. `record` inserts the transaction in the same SQL transaction.
- **Recording isn't undone by deleting.** Deleting a transaction recorded from an item doesn't move `next_due` back. The item's dialog lets the user set *Next due* by hand to fix it.
- Writes go through TanStack Query mutations, which invalidate `['money']` keys. Edits to one transaction run in order and the cache takes the saved row, as V1.2.5 made habit entries do (SAVE-2..4): reuse `queuedWrites.ts`, keyed by the transaction ID.

### 2.4 Export (format 4)

- `EXPORT_TABLES` adds, in parent → child order after the existing tables: `accounts` (`sql: 'accounts'`, no refs), `moneyCategories` (`sql: 'money_categories'`, no refs, boolean `isDefault`), `recurringItems` (`sql: 'recurring_items'`, refs `accountId`, `categoryId`), `transactions` (`sql: 'transactions'`, refs `accountId`, `toAccountId`, `categoryId`, `recurringId`). Tombstones keep the refs, never amounts, descriptions or notes.
- `EXPORT_FORMAT = 4`. `upgradeFormat3To4(raw)` adds `accounts: []`, `moneyCategories: []`, `recurringItems: []`, `transactions: []`. `importFile` applies 1→2, 2→3, then 3→4.
- An imported file from format 1–3 brings no spending categories: the app's seeded ones stay (same fixed IDs on every install).
- Merge and replace work like other rows (IMP-3, IMP-4). The preview counts Money rows under *Accounts*, *Spending categories*, *Recurring items* and *Transactions* (IMP-6).
- **Same names in a merge** (the unique-name indexes would otherwise fail the import):
  - a spending category with the same kind and name as a different one in the app is **combined** with it, as tags and categories are (`ImportPlan.combined.moneyCategories`); the file's references are remapped to the app's row;
  - an account with the same name as a different one is **renamed** "Name (imported)", never combined, because combining would mix two balances (`ImportPlan.renamedAccounts`, with a line in the preview).
- **Replace** keeps the seeded spending categories the file doesn't bring, so the preview counts them as kept, not removed.
- **CSV** (MNY-14): `transactionsCsv(transactions, accounts, categories, recurringItems)` in `src/domain/services/csvExport.ts`, using the existing quoting and formula guard. Columns: `date,type,amount,account,to_account,category,recurring,description,note`. `amount` is dollars with 2 decimals from `formatPlainAmount`, negative for expenses. The export section gets a *Transactions (CSV)* option with a date range.

## 3. Domain (`src/domain/services/money.ts`)

```ts
parseAmount(text: string): Cents | null      // "12" → 1200, "12.5" → 1250, "$1,200.00" → 120000
formatAmount(cents: Cents): string           // 120050 → "$1,200.50"; -8000 → "−$80.00"
formatPlainAmount(cents: Cents): string      // CSV: "-80.00"
signedCents(tx: Transaction, accountId?: UUID): Cents   // effect on an account, or on income/expenses
balanceOf(account: Account, txs: Transaction[]): Cents  // reference implementation for tests
monthNet(t: MonthTotal): Cents
withShares(totals: CategoryTotal[]): (CategoryTotal & { share: number })[]   // MNY-12, largest first
```

- **Parsing** trims, drops one leading `$` and thousands commas in the right places, accepts up to 2 decimals, and works on the string's digits, never `parseFloat` × 100. Zero, negative, more than 2 decimals, or more than $999,999,999.99 → `null`, and the form says *"Enter an amount between $0.01 and $999,999,999.99."*
- **Formatting** uses `Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })` on `cents / 100`, which is exact for this range. The minus shown on screen is the minus sign U+2212 (`−`), which screen readers read as "minus"; CSV uses a plain `-`.
- **Signed amounts in lists** (`moneyText.ts`): expense `−$54.20`, income `+$2,400.00`, transfer `$300.00` with the word *Transfer*. Credit card balances: `$1,240.50 owed` for a negative balance, `$20.00 credit` for a positive one.
- **Shares** are rounded for display only (`Math.round(share * 100)` %), so they may not add to exactly 100%.
- `balanceOf` is the rule in plain code; a property-style test checks that the repository's SQL balance matches it on random data.

### 3.1 Recurring schedules (`src/domain/services/recurring.ts`)

```ts
occurrence(item: { frequency; firstDate }, n: number): ISODate    // n ≥ 0
nextOnOrAfter(item, date: ISODate): ISODate                        // first occurrence ≥ date
after(item, occurrenceDate: ISODate): ISODate                      // the occurrence following it
dueOccurrences(item, today: ISODate): ISODate[]                    // next_due … today (capped, below)
dueList(items, today): { overdue: DueEntry[]; comingUp: DueEntry[] }   // MNY-17
monthlyEquivalent(item): Cents                                     // weekly ×52/12, monthly ×1, yearly /12
scheduleText(item): string                                         // "Monthly on the 1st"
```

- **Occurrences come from the anchor, never from the previous one**, so a monthly item on the 31st falls on Jan 31, Feb 28, Mar 31 (not Mar 28). `occurrence` for monthly: the anchor's day, clamped to the month's last day; yearly: same day and month, Feb 29 → Feb 28 in other years; weekly: `firstDate + 7n`.
- **New item:** `next_due = nextOnOrAfter(item, today)` (which is `first_date` when that is in the future). The dialog shows it as *Next due*, which the user can change to any occurrence of the schedule: for example the next month's, when this month's payment is already entered.
- **Changing** the frequency or first date sets `next_due = nextOnOrAfter(item, today)` (MNY-15); other edits keep it. **Resume** does the same.
- **Overdue** entries (`next_due ≤ today`) carry `moreDue = dueOccurrences(...).length − 1`, counted up to 99 ("+99 more due"), so an item left for years stays cheap. **Coming up**: `today < next_due ≤ today + 7`.
- Sort: overdue oldest first, then coming up soonest first; ties by `sort_order`.
- `monthlyEquivalent` keeps cents exact as integers: weekly `Math.round(amount * 52 / 12)`; yearly `Math.round(amount / 12)`. The Recurring tab rounds the sum to the dollar for display only.

## 4. UI (`src/features/money/`)

### 4.1 Navigation

`NAV_GROUPS` gets `{ label: 'Money', items: [item('/money', 'Money', '$')] }` between *Write* and *Review*. The drawer uses the same groups. `sectionName('/money/accounts/…')` is "Money".

### 4.2 Overview

```text
Money                                                     [ + Add transaction ]
[ Overview ] [ Transactions ] [ Recurring ] [ Months ]

Due
  Rent        $1,650.00   due Dec 1   +1 more due         [ Record ] [ Skip ]
  Phone          $45.00   due Dec 20                       [ Record ] [ Skip ]
  Coming up
  Netflix        $15.49   Dec 29                           [ Record ]

Accounts                                                  [ + Add account ]
  Checking          Checking        $3,204.18
  Wallet            Cash               $62.00
  Visa              Credit card     $1,240.50 owed
  Total                             $2,025.68
  ▸ Archived (1)

December 2026
  Income  +$4,800.00   Expenses  −$3,115.42 (recurring $2,180.00 · other $935.42)   Net  +$1,684.58

Latest transactions                                       See all →
  Dec 24   Trader Joe's       Groceries      Checking        −$54.20
  Dec 23   Rent               Housing        Checking     −$1,650.00
  Dec 20   Pay Visa           Transfer       Checking → Visa  $300.00
```

- The accounts list is a table (name, kind, balance), each name linking to its page. *Move up / Move down* are in each row's ⋯ menu, as categories have them.
- **Total** adds every live account's balance, credit cards included (negative when owed).
- Selecting a transaction opens the edit dialog.
- **Due list** (MNY-17): a list with a heading; each entry's *Record* opens the transaction dialog in record mode (§4.3), *Skip* calls `skip` and shows the toast "Skipped Rent for Dec 1.". If `StaleOccurrenceError` comes back, the dialog closes, the lists refresh, and a toast says "Rent was already recorded for Dec 1.". The section is hidden when both lists are empty.
- **Badge** (MNY-17, NAV-7): `useMoneyDue()` returns the overdue count from `dueList`; `Navigation.tsx` shows it on *Money* like `DutiesBadge`, and the menu button adds it to the duties count.

### 4.3 Transaction dialog

```text
Add transaction
( • Expense ) ( Income ) ( Transfer )
Amount       [ $ 54.20      ]
Date         [ Dec 24, 2026 ]
Account      [ Checking   ▾ ]            Transfer:  From [ Checking ▾ ]  To [ Visa ▾ ]
Category     [ Groceries  ▾ ]            (hidden for transfers)
Description  [ Trader Joe's ]
Note         [              ]
Recurring    [ None       ▾ ]            (expenses and incomes)
                         [ Cancel ]  [ Save and add another ]  [ Save ]
```

- The type is a radio group; switching type keeps amount, date and description, and clears a category of the wrong kind.
- The last used type and account are kept in memory for the session (not in settings), so the next *Add transaction* starts with them (MNY-7). With one account, it is selected.
- The date picker can't pick a date after the logical today.
- Edit mode adds **Delete** on the left, with a confirm dialog.
- **Record mode** (from the Due list): titled "Record Rent · due Dec 1", filled in from the item, linked to it; *Save and add another* is hidden; saving calls `recurringItems.record(id, occurrence, input)`. Changing the recurring item field in record mode isn't allowed.
- The **Recurring** picker lists live items of the transaction's type, plus the linked one if stopped or deleted ("Gym (stopped)", "Old lease (deleted)"). Changing it calls the normal `update` and never moves a due date (MNY-19).
- Errors show under their fields; the dialog stays open if a save fails, with the toast the app uses for failed writes.

### 4.4 Transactions tab

```text
Month [ All ▾ ]  Account [ All ▾ ]  Type [ All ▾ ]  Spending [ All ▾ ]  Category [ All ▾ ]  Search [ trader ]

December 2026
  Dec 24   Trader Joe's       Groceries      Checking        −$54.20
  …
November 2026
  …
                          [ Show more ]   Showing 100 of 1,240
```

- The filters live in the URL (`?tab=transactions&month=2026-12&account=<id>&type=expense&spending=recurring&category=<id|none>&q=trader`), read and written with `useSearchParams` as Analytics does. The text filter is debounced 200 ms.
- Rows are a list under `<h2>` month headings; each row is a button opening the dialog, with an accessible name that reads the whole row.

### 4.5 Recurring tab

```text
Recurring expenses: about $2,310 a month                  [ + Add recurring item ]
Recurring income: about $4,800 a month

Expenses
  Rent        $1,650.00   Monthly on the 1st    Checking   Housing      next Jan 1
  Netflix        $15.49   Monthly on the 29th   Visa       Entertainment next Dec 29
  Car insurance $720.00   Yearly on Mar 14      Checking   Transport    next Mar 14
Income
  Salary      $2,400.00   Weekly on Fridays…    Checking   Salary       next Jan 1
▸ Stopped (1)
```

- A table per type; each name opens the **recurring dialog**: name, type, usual amount, account, category, frequency, first date, *Next due* (§3.1), note; in edit mode **Stop** / **Resume** and **Delete** (with the usage count, MNY-16).
- Rows also offer *Move up / Move down* in their ⋯ menu.
- The empty state is MNY-16's sentence with the add button.

### 4.6 Months tab

```text
Month       Income        Expenses      Recurring     Other         Net
Dec 2026    +$4,800.00    −$3,115.42    $2,180.00     $935.42      +$1,684.58   ◂ selected
Nov 2026    +$4,800.00    −$4,930.10    $2,180.00   $2,750.10        −$130.10
…

December 2026: recurring and other
  Recurring      $2,180.00   70%   ██████████████
    Rent         $1,650.00
    Phone           $45.00   …
  Other            $935.42   30%   ██████

December 2026: expenses by category                    [ Manage categories ]
  Housing        $1,650.00   53%   ████████████████
  Groceries        $612.40   20%   ██████
  Dining out       $301.80   10%   ███
  Uncategorized     $44.00    1%   ▌
December 2026: income
  Salary         $4,800.00  100%   ████████████████████
```

- The months table is a real `<table>`; each month row is selectable (a button in its first cell), and the selection is in the URL (`?tab=months&month=2026-12`).
- The breakdown's bars are plain `<div>`s scaled to the largest row, `aria-hidden`, with amount and percentage in text (NFR-40). Each category name links to the Transactions tab filtered to it and the month; *Recurring* and *Other* link to it filtered by spending.
- **Manage categories** opens a dialog with two lists (Expenses, Income): add, rename, move up/down, archive/restore, delete with the usage count (MNY-10).

### 4.7 Account page and account dialog

- `/money/accounts/:id`: back link to Money, name and kind, the balance, **Edit**, **Archive** / **Restore**, **Delete** (disabled with *"Accounts in use by transactions or recurring items can be archived instead."* when it has any), then its transactions with a *Balance* column (running balance), 100 at a time.
- The account dialog: name, kind, starting balance (*Amount owed* for a credit card, stored negative; *Starting balance* for others, which may be negative), starting date, note. Changing an existing account's kind to or from credit card keeps the stored balance and relabels it.

## 5. Testing

- **`money.test.ts`:** `parseAmount` (plain, decimals, `$`, commas, bad commas, 3 decimals, zero, negative, the maximum and one cent more, whitespace); `formatAmount` and `formatPlainAmount` (negative, large, cents); sums of many 10-cent amounts stay exact; `signedCents`; `balanceOf` (opening date, transfers both ways, credit cards); `withShares`.
- **`recurring.test.ts`:** monthly on the 31st through February and back, yearly on Feb 29, weekly; `nextOnOrAfter` on and between occurrences; `dueOccurrences` and the 99 cap; `dueList` overdue vs coming up (the 7-day edge) and sorting; `monthlyEquivalent` for each frequency; `scheduleText`.
- **Repositories (SQLite in tests):** create/update/remove for each; the CHECK constraints (transfer to itself, category on a transfer); `balances()` matches `balanceOf` on random data; transactions before the opening date ignored; `monthTotals` and `categoryTotals` exclude transfers and deleted rows; `forAccount` running balance; filters, text with `%` and `_`, paging; `remove` of an account in use throws; deleting a category clears it on its transactions; recurring `record` inserts and advances in one transaction, `record`/`skip` with a stale occurrence throw and write nothing; schedule edits and resume recompute `next_due`; deleting an item keeps its transactions linked; `monthTotals` and `recurringTotals` split recurring and other.
- **Migration:** 5 → 6 on a populated database; seeded categories and their IDs.
- **Export/import:** format 4 round trip; tombstones keep refs and drop amounts and text; a format 3 file upgrades with empty Money; merge keeps the newer copy; preview counts. **CSV:** columns, negative expenses, quoting, formula guard.
- **Components (jsdom + axe):** the empty state; adding an account then a transaction, and the balance updating; *Save and add another*; editing and deleting; transfers; the Overview total and *owed*; filters in the URL and "Nothing matches these filters."; the Due list (record with a changed amount, skip, coming up, +N more due, the badge); the Recurring tab (add, monthly equivalent, stop, resume, delete); linking by hand; the Spending filter; the Months table's recurring and other columns and breakdown with links; *Manage categories*; the account page's running balance and disabled Delete; the Money group in the sidebar and drawer.
- **Perf:** NFR-38 on the Money dataset (added to `tests/fixtures/seed.ts`): Overview, Months and the first 100 transactions under 300 ms; a filter change under 200 ms; balances and totals after a save under 100 ms.

## 6. Open questions

None blocking. Decided while writing, open to change in review:

- **Future-dated transactions** aren't allowed (MNY-6): planned payments come with recurring transactions later.
- **Spending categories are their own list**, not the life categories: *Groceries* and *Salary* don't describe habits, and the life category *Money* stays for money habits and goals.
- **No search, daily view or timeline items for Money** in V1.3.0, so the first release stays small.
- **Due items never record themselves**: the user confirms each one (decided with the user). Deleting a recorded transaction doesn't move the item back; *Next due* can be set by hand instead.
- **Several missed occurrences are recorded one at a time**, oldest first, so each gets its own amount and date. A *Record all* button can come later if it's needed.
- **An account with transactions can't be deleted**, only archived, so a deletion never changes other accounts' balances through transfers.
