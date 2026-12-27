# Life DB V1.3.0 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V1 design](../v1/design.md) (layers, repositories, IDs, soft deletes, logical dates) · [V1.5 design](../v1.5/design.md) §2.1 (export format) · [V2.2 design](../v2.2/design.md) §2.4 (the last format upgrade)

## 1. Overview

```text
/money                MoneyPage      tabs: Overview · Transactions · Months   (?tab=, filters in the URL)
/money/accounts/:id   AccountPage    balance, details, transactions with running balance
  TransactionDialog · AccountDialog · MoneyCategoriesDialog
        │
  src/features/money/   hooks (TanStack Query) · moneyText.ts (sentences, signed amounts)
        │
  src/domain/services/money.ts   (pure, NFR-39, NFR-41)
    parseAmount · formatAmount · signedCents · balanceOf · monthTotals · categoryTotals
        │
  repositories: accounts · moneyCategories · transactions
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

CREATE TABLE transactions (
  id            TEXT PRIMARY KEY,                  -- UUID v7, newId()
  type          TEXT NOT NULL CHECK (type IN ('expense','income','transfer')),
  amount_cents  INTEGER NOT NULL CHECK (amount_cents BETWEEN 1 AND 99999999999),
  date          TEXT NOT NULL,                     -- logical date (SET-4), never after today
  account_id    TEXT NOT NULL REFERENCES accounts(id),   -- expense/income: the account; transfer: from
  to_account_id TEXT REFERENCES accounts(id),            -- transfer only
  category_id   TEXT REFERENCES money_categories(id),    -- expense/income only; NULL = Uncategorized
  description   TEXT CHECK (description IS NULL OR length(description) <= 200),
  note          TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT,
  CHECK ((type = 'transfer') = (to_account_id IS NOT NULL)),
  CHECK (to_account_id IS NULL OR to_account_id <> account_id),
  CHECK (type <> 'transfer' OR category_id IS NULL)
);
CREATE INDEX ix_transactions_date ON transactions(date DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX ix_transactions_account ON transactions(account_id, date) WHERE deleted_at IS NULL;
CREATE INDEX ix_transactions_to_account ON transactions(to_account_id, date)
  WHERE deleted_at IS NULL AND to_account_id IS NOT NULL;
CREATE INDEX ix_transactions_category ON transactions(category_id, date) WHERE deleted_at IS NULL;
```

- The migration also **seeds the default spending categories** (MNY-10) with fixed IDs, as `0002_seed_categories.sql` does, so every install shares them (FC-5) and merges don't duplicate them. The IDs are `DEFAULT_MONEY_CATEGORY_IDS` in `src/domain/ids.ts` (`0190a6e0-0000-7000-8001-0000000000NN`, NN = 01..13 in MNY-10's order).
- Notes are capped at 1,000 characters by the domain schema (zod), like other notes, not by SQL.
- **Upgrades:** the pre-migration backup (NFR-3, DIST-3) runs as for every migration. `tests/migrations.test.ts` gets a 5 → 6 case: existing data unchanged, the three tables present, 13 categories seeded.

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
interface Transaction { id; type: TransactionType; amountCents: Cents; date: ISODate;
  accountId: UUID; toAccountId?: UUID; categoryId?: UUID; description?: string; note?: string;
  createdAt; updatedAt }
```

Zod schemas in `src/domain/schemas.ts` validate inputs: `amountCents` an integer in 1..99,999,999,999; `date ≤ today` (logical); transfer ⇔ `toAccountId`, different from `accountId`; a category only on expense and income, and of the same kind as the type.

### 2.3 Repositories (`src/domain/repositories.ts`, `src/data/sqlite/repositories/`)

```ts
interface AccountRepository {
  list(opts?: { includeArchived?: boolean }): Promise<Account[]>;
  get(id: UUID): Promise<Account | null>;
  create(input: AccountInput): Promise<Account>;
  update(id: UUID, patch: Partial<AccountInput>): Promise<Account>;
  reorder(ids: UUID[]): Promise<void>;
  archive(id: UUID): Promise<void>;  restore(id: UUID): Promise<void>;
  remove(id: UUID): Promise<void>;   // throws AccountInUseError when it has live transactions (MNY-5)
  /** MNY-4: every account's balance (archived included), one query. */
  balances(): Promise<Map<UUID, Cents>>;
}

interface MoneyCategoryRepository {
  list(opts?: { includeArchived?: boolean }): Promise<MoneyCategory[]>;
  create; update; reorder; archive; restore;
  usage(id: UUID): Promise<number>;                     // live transactions using it
  remove(id: UUID): Promise<void>;                      // clears category_id on its transactions, same SQL transaction
}

interface TransactionRepository {
  list(filters: TransactionFilters, page: { limit: number; offset: number }): Promise<{ rows: Transaction[]; total: number }>;
  get(id: UUID): Promise<Transaction | null>;
  create(input: TransactionInput): Promise<Transaction>;
  update(id: UUID, patch: Partial<TransactionInput>): Promise<Transaction>;
  remove(id: UUID): Promise<void>;
  /** MNY-11: income and expense totals per month, from `from` (a month) to `to`. Transfers excluded. */
  monthTotals(from: ISOMonth, to: ISOMonth): Promise<MonthTotal[]>;
  /** MNY-12: totals per (kind, category) for one month; category null = Uncategorized. */
  categoryTotals(month: ISOMonth): Promise<CategoryTotal[]>;
  /** For an account page: its transactions with the running balance after each, newest first. */
  forAccount(accountId: UUID, page): Promise<{ rows: (Transaction & { balanceAfter: Cents })[]; total: number }>;
  firstDate(): Promise<ISODate | null>;
}

type TransactionFilters = { month?: ISOMonth; accountId?: UUID; type?: TransactionType;
  categoryId?: UUID | 'none'; text?: string };
```

- **Balances** (MNY-4) are one `GROUP BY` over the three indexed sides: `+amount` for incomes into `account_id` and transfers into `to_account_id`, `−amount` for expenses and transfers out of `account_id`, only where `date ≥ opening_date`, added to `opening_balance_cents`. No balance is stored.
- **Running balance** on an account page: a window function (`SUM(...) OVER (ORDER BY date, id)`) over the account's transactions, then sorted newest first and paged.
- **Text filter**: `description LIKE ? OR note LIKE ?` with `%…%` and `ESCAPE`, case ignored (`COLLATE NOCASE`). No FTS in V1.3.0: 20,000 short rows scan well under NFR-38's 200 ms.
- **Account filter** matches a transfer on either side.
- Writes go through TanStack Query mutations, which invalidate `['money']` keys. Edits to one transaction run in order and the cache takes the saved row, as V1.2.5 made habit entries do (SAVE-2..4): reuse `queuedWrites.ts`, keyed by the transaction ID.

### 2.4 Export (format 4)

- `EXPORT_TABLES` adds, in parent → child order after the existing tables: `accounts` (`sql: 'accounts'`, no refs), `moneyCategories` (`sql: 'money_categories'`, no refs, boolean `isDefault`), `transactions` (`sql: 'transactions'`, refs `accountId`, `toAccountId`, `categoryId`). Tombstones keep the refs, never amounts, descriptions or notes.
- `EXPORT_FORMAT = 4`. `upgradeFormat3To4(raw)` adds `accounts: []`, `moneyCategories: []`, `transactions: []`. `importFile` applies 1→2, 2→3, then 3→4.
- An imported file from format 1–3 brings no spending categories: the app's seeded ones stay (same fixed IDs on every install).
- Merge and replace work like other rows (IMP-3, IMP-4). The preview counts Money rows under *Accounts*, *Spending categories* and *Transactions* (IMP-6).
- **CSV** (MNY-14): `transactionsCsv(transactions, accounts, categories)` in `src/domain/services/csvExport.ts`, using the existing quoting and formula guard. Columns: `date,type,amount,account,to_account,category,description,note`. `amount` is dollars with 2 decimals from `formatPlainAmount`, negative for expenses. The export section gets a *Transactions (CSV)* option with a date range.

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

## 4. UI (`src/features/money/`)

### 4.1 Navigation

`NAV_GROUPS` gets `{ label: 'Money', items: [item('/money', 'Money', '$')] }` between *Write* and *Review*. The drawer uses the same groups. `sectionName('/money/accounts/…')` is "Money".

### 4.2 Overview

```text
Money                                                     [ + Add transaction ]
[ Overview ] [ Transactions ] [ Months ]

Accounts                                                  [ + Add account ]
  Checking          Checking        $3,204.18
  Wallet            Cash               $62.00
  Visa              Credit card     $1,240.50 owed
  Total                             $2,025.68
  ▸ Archived (1)

December 2026
  Income  +$4,800.00   Expenses  −$3,115.42   Net  +$1,684.58

Latest transactions                                       See all →
  Dec 24   Trader Joe's       Groceries      Checking        −$54.20
  Dec 23   Rent               Housing        Checking     −$1,650.00
  Dec 20   Pay Visa           Transfer       Checking → Visa  $300.00
```

- The accounts list is a table (name, kind, balance), each name linking to its page. *Move up / Move down* are in each row's ⋯ menu, as categories have them.
- **Total** adds every live account's balance, credit cards included (negative when owed).
- Selecting a transaction opens the edit dialog.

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
                         [ Cancel ]  [ Save and add another ]  [ Save ]
```

- The type is a radio group; switching type keeps amount, date and description, and clears a category of the wrong kind.
- The last used type and account are kept in memory for the session (not in settings), so the next *Add transaction* starts with them (MNY-7). With one account, it is selected.
- The date picker can't pick a date after the logical today.
- Edit mode adds **Delete** on the left, with a confirm dialog.
- Errors show under their fields; the dialog stays open if a save fails, with the toast the app uses for failed writes.

### 4.4 Transactions tab

```text
Month [ All ▾ ]  Account [ All ▾ ]  Type [ All ▾ ]  Category [ All ▾ ]  Search [ trader    ]

December 2026
  Dec 24   Trader Joe's       Groceries      Checking        −$54.20
  …
November 2026
  …
                          [ Show more ]   Showing 100 of 1,240
```

- The filters live in the URL (`?tab=transactions&month=2026-12&account=<id>&type=expense&category=<id|none>&q=trader`), read and written with `useSearchParams` as Analytics does. The text filter is debounced 200 ms.
- Rows are a list under `<h2>` month headings; each row is a button opening the dialog, with an accessible name that reads the whole row.

### 4.5 Months tab

```text
Month       Income        Expenses       Net
Dec 2026    +$4,800.00    −$3,115.42     +$1,684.58   ◂ selected
Nov 2026    +$4,800.00    −$4,930.10       −$130.10
…

December 2026: expenses                                [ Manage categories ]
  Housing        $1,650.00   53%   ████████████████
  Groceries        $612.40   20%   ██████
  Dining out       $301.80   10%   ███
  Uncategorized     $44.00    1%   ▌
December 2026: income
  Salary         $4,800.00  100%   ████████████████████
```

- The months table is a real `<table>`; each month row is selectable (a button in its first cell), and the selection is in the URL (`?tab=months&month=2026-12`).
- The breakdown's bars are plain `<div>`s scaled to the largest row, `aria-hidden`, with amount and percentage in text (NFR-40). Each category name links to the Transactions tab filtered to it and the month.
- **Manage categories** opens a dialog with two lists (Expenses, Income): add, rename, move up/down, archive/restore, delete with the usage count (MNY-10).

### 4.6 Account page and account dialog

- `/money/accounts/:id`: back link to Money, name and kind, the balance, **Edit**, **Archive** / **Restore**, **Delete** (disabled with *"Accounts with transactions can be archived instead."* when it has any), then its transactions with a *Balance* column (running balance), 100 at a time.
- The account dialog: name, kind, starting balance (*Amount owed* for a credit card, stored negative; *Starting balance* for others, which may be negative), starting date, note. Changing an existing account's kind to or from credit card keeps the stored balance and relabels it.

## 5. Testing

- **`money.test.ts`:** `parseAmount` (plain, decimals, `$`, commas, bad commas, 3 decimals, zero, negative, the maximum and one cent more, whitespace); `formatAmount` and `formatPlainAmount` (negative, large, cents); sums of many 10-cent amounts stay exact; `signedCents`; `balanceOf` (opening date, transfers both ways, credit cards); `withShares`.
- **Repositories (SQLite in tests):** create/update/remove for each; the CHECK constraints (transfer to itself, category on a transfer); `balances()` matches `balanceOf` on random data; transactions before the opening date ignored; `monthTotals` and `categoryTotals` exclude transfers and deleted rows; `forAccount` running balance; filters, text with `%` and `_`, paging; `remove` of an account in use throws; deleting a category clears it on its transactions.
- **Migration:** 5 → 6 on a populated database; seeded categories and their IDs.
- **Export/import:** format 4 round trip; tombstones keep refs and drop amounts and text; a format 3 file upgrades with empty Money; merge keeps the newer copy; preview counts. **CSV:** columns, negative expenses, quoting, formula guard.
- **Components (jsdom + axe):** the empty state; adding an account then a transaction, and the balance updating; *Save and add another*; editing and deleting; transfers; the Overview total and *owed*; filters in the URL and "Nothing matches these filters."; the Months table and breakdown with links; *Manage categories*; the account page's running balance and disabled Delete; the Money group in the sidebar and drawer.
- **Perf:** NFR-38 on the Money dataset (added to `tests/fixtures/seed.ts`): Overview, Months and the first 100 transactions under 300 ms; a filter change under 200 ms; balances and totals after a save under 100 ms.

## 6. Open questions

None blocking. Decided while writing, open to change in review:

- **Future-dated transactions** aren't allowed (MNY-6): planned payments come with recurring transactions later.
- **Spending categories are their own list**, not the life categories: *Groceries* and *Salary* don't describe habits, and the life category *Money* stays for money habits and goals.
- **No search, daily view or timeline items for Money** in V1.3.0, so the first release stays small.
- **An account with transactions can't be deleted**, only archived, so a deletion never changes other accounts' balances through transfers.
