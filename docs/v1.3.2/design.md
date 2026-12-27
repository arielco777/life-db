# Life DB V1.3.2 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V1.3.0 design](../v1.3.0/design.md) · [V1.3.1 design](../v1.3.1/design.md) · [V2.2 design](../v2.2/design.md) (`pace.ts`, `amountSeries`)

## 1. Overview

```text
/money?tab=networth    NetWorthTab     totals · changes · chart (12 months / all time) · assets / debts · debts list
/money/accounts/:id    AccountPage     + payoff estimate and Pay more (debts) · goals counting it
/money (Overview)      + Savings goals section; total labelled Net worth
/goals/:id             GoalPage        account-balance goals: amount from balances, pace from balance series
        │
  src/domain/services/payoff.ts     payoff(balance, aprBps, payment) · withExtra
  src/domain/services/netWorth.ts   netWorthByMonth · netWorthNow
  src/domain/services/accountGoal.ts accountGoalSeries → pace.ts
        │
  AccountRepository + monthEnds(from, to) · GoalRepository + accounts links
  migration 0008_savings_debt.sql (schema version 8) · export format 6
```

## 2. Data

### 2.1 Migration `0008_savings_debt.sql`

**Table rebuilds.** `accounts.kind`, `recurring_items.type` and `transactions`' transfer CHECK (which forbade a transfer with a `recurring_id`) have CHECK constraints that SQLite can't alter, so the three tables are rebuilt the documented way (create `x_new`, copy, drop `x`, rename `x_new` to `x`, recreate indexes). Other tables reference them (`transactions`, `recurring_items`, `budgets` indirectly), so the rebuild must run with foreign keys off:

- `migrate.ts` gains a per-migration flag, set by a first-line marker in the SQL file: `-- migrate: foreign-keys-off`. When any pending migration has it, the runner sends `PRAGMA foreign_keys = OFF` **before** the transaction, runs the migrations in the one transaction as today, runs `PRAGMA foreign_key_check` inside it and fails (rolls back) if it returns any row, then sends `PRAGMA foreign_keys = ON` whatever happened. The pre-migration backup (NFR-3) runs first, as always. This is SQLite's documented procedure for schema changes, and keeps DIST-3's all-or-nothing rule (NFR-47).
- The comment in `migrate.ts` ("no PRAGMA foreign_keys") is updated to say the runner, not migrations, handles it.

```sql
-- accounts: new kinds and debt fields
CREATE TABLE accounts_new (
  …same columns as 0006…,
  kind                  TEXT NOT NULL CHECK (kind IN ('cash','checking','savings','credit_card','loan','mortgage')),
  apr_bps               INTEGER CHECK (apr_bps IS NULL OR apr_bps BETWEEN 0 AND 9999),   -- 23.99% = 2399
  monthly_payment_cents INTEGER CHECK (monthly_payment_cents IS NULL OR monthly_payment_cents BETWEEN 1 AND 99999999999),
  CHECK (kind IN ('credit_card','loan','mortgage') OR (apr_bps IS NULL AND monthly_payment_cents IS NULL))
);
INSERT INTO accounts_new (…) SELECT …, NULL, NULL FROM accounts;
DROP TABLE accounts;  ALTER TABLE accounts_new RENAME TO accounts;
CREATE UNIQUE INDEX ux_accounts_name …;   -- as in 0006

-- recurring_items: transfers
CREATE TABLE recurring_items_new (
  …same columns as 0006…,
  type          TEXT NOT NULL CHECK (type IN ('expense','income','transfer')),
  to_account_id TEXT REFERENCES accounts(id),
  CHECK ((type = 'transfer') = (to_account_id IS NOT NULL)),
  CHECK (to_account_id IS NULL OR to_account_id <> account_id),
  CHECK (type <> 'transfer' OR category_id IS NULL)
);
-- copy, drop, rename, recreate ix_recurring_due

-- transactions: a recorded recurring transfer keeps its link (MNY-20)
CREATE TABLE transactions_new (
  …same columns as 0006…,
  CHECK (type <> 'transfer' OR category_id IS NULL)     -- was: no category AND no recurring_id
);
-- copy, drop, rename, recreate all 5 indexes (ix_transactions_date, _account, _to_account, _category, _recurring)

-- savings goals (SAV-1)
CREATE TABLE goal_accounts (
  id          TEXT PRIMARY KEY,               -- naturalId('goal_account', goal_id, account_id)
  goal_id     TEXT NOT NULL REFERENCES goals(id),
  account_id  TEXT NOT NULL REFERENCES accounts(id),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE UNIQUE INDEX ux_goal_accounts ON goal_accounts(goal_id, account_id);
CREATE INDEX ix_goal_accounts_account ON goal_accounts(account_id) WHERE deleted_at IS NULL;
```

- **Goals aren't rebuilt.** `goals.progress_mode`'s CHECK allows only milestones, manual and numeric, and the table has search triggers. An account-balance goal is stored as `progress_mode = 'numeric'` with `progress_unit = '$'`, `progress_target` = the target in dollars, and **live `goal_accounts` rows**. The repository maps it to `progressMode: 'account'` in the domain, so no other code sees the trick; `progress_current` is left as it was (it keeps the numeric value for switching back, GOAL-4 change). `NaturalIdKind` gains `'goal_account'`.
- **Migration tests:** 7 → 8 on a populated database: every account, recurring item, transaction and budget row kept with its references, all indexes present; `foreign_key_check` empty; a forced failure inside the migration leaves schema 7 and foreign keys back on.

### 2.2 Types and repositories

```ts
type AccountKind = 'cash' | 'checking' | 'savings' | 'credit_card' | 'loan' | 'mortgage';
const DEBT_KINDS = ['credit_card', 'loan', 'mortgage'] as const;
interface Account { …; aprBps?: number; monthlyPaymentCents?: Cents }
interface RecurringItem { …; type: TransactionType; toAccountId?: UUID }
type ProgressMode = 'milestones' | 'manual' | 'numeric' | 'account';
interface Goal { …; accountIds: UUID[] }   // non-empty only for 'account'

interface AccountRepository {
  …;
  /** NET-3: each account's balance at the end of each month in the range. One GROUP BY (account, month). */
  monthEnds(from: ISOMonth, to: ISOMonth): Promise<{ accountId: UUID; month: ISOMonth; balance: Cents }[]>;
  /** SAV-3: daily net change per account since a date, for balance series. */
  dailyChanges(accountIds: UUID[], from: ISODate): Promise<{ accountId: UUID; date: ISODate; cents: Cents }[]>;
}
```

- `monthEnds` sums each account's signed effects (MNY-4: on or after its opening date) per month, then the domain accumulates them with the opening balance. 10 accounts × 96 months is small.
- `GoalRepository.create/update` write `goal_accounts` in the same SQL transaction; `get/list` load `accountIds`. Recording GOAL-8 progress points is skipped for account goals. `progressHistory(id, 'account')` returns the account goal's balance series (§3.3), worked out from `dailyChanges`, so the existing pace UI uses it unchanged.
- `AccountRepository.usage` also counts live `goal_accounts` rows (MNY-5 change). `remove` refuses accounts in use, as before.
- `RecurringItemRepository.record` creates a transfer for a transfer item (`to_account_id` copied).
- Zod: transfer items need `toAccountId`, no category; APR and payment only on debt kinds; account goals need at least one live asset account and a target above 0.

### 2.3 Export (format 6)

- `accounts` gains `aprBps`, `monthlyPaymentCents`; `recurringItems` gains `toAccountId` (a ref); new `goalAccounts` table (refs `goalId`, `accountId`) after `goals` and `accounts`. Goals export as stored (numeric with `$`), so the file mirrors the tables.
- `EXPORT_FORMAT = 6`; `upgradeFormat5To6(raw)` adds `goalAccounts: []` and nulls for the new columns.
- Merge renames of same-name accounts (V1.3.0) remap `goalAccounts.accountId` too.

## 3. Domain

### 3.1 `payoff.ts` (DEBT-3, DEBT-4)

```ts
payoff(owedCents: Cents, aprBps: number, paymentCents: Cents, from: ISOMonth):
  | { kind: 'paid'; month: ISOMonth; months: number; interestCents: Cents }
  | { kind: 'never'; minimumCents: Cents }          // payment ≤ first month's interest
  | { kind: 'too_long' }                            // > 600 months
withExtra(owed, aprBps, payment, extra, from) → { base, faster, monthsSooner, interestSaved }
```

- Monthly loop in integer cents: `interest = round(owed × aprBps / 120000)`; `owed = owed + interest − payment`; the last payment is only what's left. Months counted from next month (`from` + 1). Interest totals the monthly interest.
- `never` when `payment ≤ round(owed × aprBps / 120000)`; `minimumCents` is that interest itself, shown as "Pay more than $X a month" (DEBT-3's wording: any payment above it works).
- Payment source (DEBT-2): `account.monthlyPaymentCents ?? sum(monthlyEquivalent of live transfer items into it)`, with the source returned for the "using your recurring transfer" note.

### 3.2 `netWorth.ts` (NET-1..3)

- `netWorthByMonth(accounts, monthEnds, today)`: per month, the sum of balances of accounts with `openingDate ≤ month end`; the current month uses today's balances. Returns `{ month, netWorth, assets, owed }[]` (assets = positive balances of asset kinds plus positive debt balances; owed = negative balances, as a positive number).
- `changes(series)`: this month vs the previous month's end; 12 months vs the end of the month 12 months ago (or the first point).

### 3.3 `accountGoal.ts` (SAV-1..3)

- `accountGoalAmount(goal, balances)`: sum of the linked accounts' balances, in dollars (`cents / 100`) for `pace.ts`, which works in goal units.
- `accountGoalSeries(goal, accounts, dailyChanges, today)`: the linked accounts' total balance at the end of each day with a change since the goal's start, as `GoalProgressPoint`-shaped points with `mode: 'account'`; The goal repository serves these points from `progressHistory(id, 'account')` (§2.2), and `amountSeries` (V2.2) uses them like numeric history, with no assumed start point (the balance before the start is known).
- PACE-1's "has a goal target" holds for account goals (their target amount).

## 4. UI

### 4.1 Recurring transfers

- The recurring dialog's type gains *Transfer* with From and To pickers, category hidden. The Recurring tab adds a **Transfers** table and the monthly line. The Due list shows "Checking → Savings". Record mode opens the transaction dialog as a transfer.

### 4.2 Accounts and debt

- The account dialog's kinds add Loan and Mortgage. Debt kinds show **APR (%)** and **Monthly payment**, both optional.
- The account page of a debt adds a **Payoff** section:

```text
Payoff
  Owed $12,400.00 · APR 6.5% · $450.00 a month (using your recurring transfer)
  Paid off by March 2031, about $3,412.00 in interest.

  Pay more each month  [ $ 100 ]
  Paid off by August 2029, 19 months sooner, saving about $1,104.00 in interest.
```

- The *Pay more* input updates as the user types (debounced 150 ms); its result is a live region (`aria-live="polite"`).
- Asset account pages list **Goals counting this account**.

### 4.3 Net worth tab

```text
Net worth $48,210.00 · assets $72,400.00 · owed $24,190.00
+$1,240.00 this month · +$9,880.00 in 12 months
( • 12 months ) ( All time )
[ line chart of month-end net worth ]                          Show as table
Assets                               Debts
  Checking        $3,204.18            Visa           $1,240.50 owed
  Savings        $69,195.82            Car loan      $12,400.00 owed
Paying off                                            Total owed $24,190.00
  Car loan   $12,400.00  6.5%   $450.00   Mar 2031   →
  Visa        $1,240.50  23.99% —         add a payment →
  Debt-free by March 2031  (shown only when every debt has an estimate)
```

- The chart reuses the analytics chart components (`BarChart` with its line, or the trend line chart, whichever draws a line series), with *Show as table* (UI-8). Negative net worth draws below a zero line.
- The range choice is in the URL (`?tab=networth&range=all`).

### 4.4 Goals

- The goal form's progress mode gains **Account balance**: an account multi-select (live asset accounts) and **Target amount ($)**. The goal page shows "$6,240.00 of $10,000.00", the linked accounts, and Pace from the balance series.
- With no accounts yet, the option is disabled with *"Add an account in Money first."*
- The Overview's **Savings goals** section lists active account goals: title, "$6,240 of $10,000", verdict (PACE-4).

## 5. Testing

- **Migration 7 → 8** with the foreign-keys-off runner: rows and references kept, `foreign_key_check` empty, failure rolls back to 7 with foreign keys on.
- **`payoff.test.ts`:** zero APR, a typical loan against a known amortization table (to the cent), the last partial payment, `never` at and just above the interest, `too_long`, `withExtra`.
- **`netWorth.test.ts`:** accounts opened mid-range, archived included, debts negative, transfers net zero, the current month from today, `changes` with short history.
- **`accountGoal.test.ts`:** two accounts, transactions before and after the goal start, pace through `paceOf`, an edited past transaction changing the series.
- **Repositories:** `monthEnds`, `dailyChanges`, goal account links, account goal mapping to `'account'` and back to numeric, recurring transfer record, usage counting goals.
- **Export format 6** round trip and upgrade from 5.
- **Components (jsdom + axe):** recurring transfer add and record; debt fields; payoff messages (paid, never, too long, missing APR or payment) and Pay more; Net worth tab with chart table and range; account goal form, page and Overview section; archive warning for an account a goal counts.
- **Perf:** NFR-45.

## 6. Open questions

None blocking. Decided while writing (the user asked for the recommended choices):

- **Goals keep their table**: an account goal is stored as a numeric goal with linked accounts, to avoid rebuilding `goals` and its search triggers.
- **Interest is estimated monthly at APR ÷ 12** with no compounding detail beyond that; it's an estimate.
- **Assets on the Net worth tab include a debt account in credit**, so assets + (−owed) always equals net worth.
- **Months before an account's starting date** don't count it: its history starts when it was added.
