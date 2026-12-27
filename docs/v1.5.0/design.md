# Life DB V1.5.0 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: V1.3.x money (`src/domain/services/money*.ts`, `netWorth.ts`, budgets), V1.2.6 timeline (`timeline.ts`), V2.0.1 search (`search.ts`, `SearchProvider`), the daily view (`src/features/day/`)

## 1. Overview

```text
Search popover      + Transactions · Recurring · Accounts groups; amount search
Daily view          + Money section (totals, transactions, due items, Add)
Timeline            + 4 money kinds, from a pure function
Settings            + Day: Show money · Money: Show on the timeline from
        │
domain: moneyMoments.ts (pure, NFR-36) · amountQuery() in searchQuery.ts
data:   0011_money_search.sql (schema 11): search_index rows + triggers for money
```

## 2. Data

### 2.1 Migration `0011_money_search.sql` (schema 11)

Money records join the existing FTS table `search_index` (V1 §search), with triggers like the journal's (insert → index if live; update → drop and re-index if live; delete → drop):

| `entity_type` | `title` | `body` | `date` |
| --- | --- | --- | --- |
| `transaction` | description, or `''` | note, category name, account name, and for a transfer the to-account name | the transaction's date |
| `recurring_item` | name | note, category name, account name | `next_due` |
| `account` | name | note | `opening_date` |

- **Names change:** renaming a spending category or account re-indexes its transactions and recurring items (an `AFTER UPDATE OF name` trigger on `money_categories` and `accounts` that rewrites their rows). Renames are rare; the cost is one statement per rename.
- **Backfill:** the migration indexes every live money record.
- **Amounts aren't in the FTS text.** They're matched by SQL on `amount_cents` (§3.1), so "42" doesn't match a description containing 42.
- Migration test 10 → 11: rows indexed, a rename re-indexed, deleted records absent.
- **No export change:** the index isn't exported (as before).

### 2.2 Settings

| Key | Default | Portable (exported) | Meaning |
| --- | --- | --- | --- |
| `day.show_money` | `true` | yes | MNY-29 |
| `money.large_from_cents` | `50000` | yes | TIME-11, 100 to 100,000,000 |

Both are added to `PORTABLE_SETTINGS` as **optional** keys in `portableSettingsSchema`, so older files import (they take the defaults). If making them optional needs an export format bump, record it in the design sync.

## 3. Search

### 3.1 Repository

- `SearchType` gains `'transaction' | 'recurring_item' | 'account'`, and `SearchHit` the fields money needs: `amountCents`, `accountName`, `archived` (accounts).
- **Text:** the existing FTS query, with the new entity types joined to their tables for the display fields, and `deleted_at IS NULL` checks.
- **Amount** (MNY-24): `amountQuery(text): Cents | null` in `src/domain/services/searchQuery.ts` (pure, tested): accepts `42`, `42.5`, `42.50`, `$42.50`, `1,200`, `1,200.00`; anything else → `null`. When it returns a value, a second query finds live transactions and recurring items with that `amount_cents`, merged into their groups ahead of text matches, newest first.
- **Filters** (MNY-26): types filter as before; the date range applies with `transactions.date BETWEEN`; when a life category or a tag is set, money types are dropped from the query.
- **Browse** (SRCH-9): the `BROWSE` table gains the three types (table, date column, first line).

### 3.2 UI

- `SearchResults`: three new groups after the existing ones, titled *Transactions*, *Recurring*, *Accounts*. A transaction row: title (description or category name), then *"$42.50 · Mar 3 · Checking"*.
- `hitPath`: `transaction` → `/money?tab=transactions&tx=<id>`; `recurring_item` → `/money?tab=recurring&item=<id>`; `account` → `/money?tab=accounts&account=<id>`. The Money page reads these and opens the dialog or selects and scrolls to the row (with focus, for keyboards).
- Filter popover: the record types list gains the three money types, in a *Money* sub-group.

## 4. Daily view

- `MoneySection` in `src/features/day/`, rendered by `DayPage` after the goals section when `day.show_money` is on and an account exists.
- Data: one query for the date's live transactions (with category and account names) and the recurring items due on that date (`next_due <= date` occurrences that fall on it, via the existing `dueOccurrences` helper), through the money repository, added to `useDay`'s queries so the day loads in one pass (NFR-62).
- Totals: spending = expenses, received = incomes; transfers are listed but not counted.
- *Record* and *Skip* call the existing recurring mutations (optimistic). *Add transaction* opens `TransactionDialog` with `date` preset.
- The section only re-renders when money for that date changes (DAY-7): its query key is `['day-money', date]`, invalidated by money mutations that touch that date.

## 5. Timeline

### 5.1 `moneyMoments` (`src/domain/services/moneyMoments.ts`, pure)

```ts
type MoneyItem =
  | { kind: 'large'; date; transactionId; title; amountCents; type: 'expense' | 'income'; categoryName? }
  | { kind: 'budget'; month; what: 'over' | 'back'; budgetId; categoryName | null /* total */; overByCents? }
  | { kind: 'savings_debt'; month; what: 'paid_off'; accountId; name }
  | { kind: 'savings_debt'; month; what: 'net_worth'; levelCents }
  | { kind: 'recurring'; date; what: 'started' | 'stopped'; itemId; name; amountCents?; frequency? }
  | { kind: 'recurring'; date; what: 'changed'; itemId; name; fromCents; toCents; frequency };
```

`TimelineKind` gains `'large' | 'budget' | 'savings_debt' | 'recurring'`; `TimelineItem` gains `MoneyItem`. Items with a `month` sort at the month's end, like change items.

- **Large** (TIME-11): live expenses and incomes with `amount_cents >= large_from_cents` and `recurring_id IS NULL`.
- **Budget** (TIME-12): for each full past month, the existing budget month computation (BUD, with carry-over) per budget; *over* when spent > available; *back* when within and the month before was over.
- **Paid off** (TIME-13): for each debt account, the first month-end whose balance is ≥ 0 after one that was < 0, from the existing balances by month.
- **Net worth** (TIME-13): `netWorthByMonth` over the account history; for each month, each multiple of $10,000 above the highest level reached so far → one item. Starts from the first month with an account; a starting net worth isn't an item.
- **Recurring** (TIME-14): *started* = the item's first linked transaction's date; *stopped* = `stopped_at`; *changed*: walk the item's linked transactions in date order, track runs of equal `amount_cents`; a change is a run of length ≥ 2 followed by a run of length ≥ 2, or followed by the final run, at the second run's first date.
- Inputs come from repositories by **year** (the timeline loads by year, TIME-9). Budgets and net worth need history before the year (the month before; the highest level so far): the function receives what it needs, computed once per page load and cached.

### 5.2 UI

- `TimelinePage` renders the new kinds with their text (requirements' examples), money formatted with the existing helper. Kind markers are words (NFR-37): *Large*, *Budget*, *Savings and debt*, *Recurring*.
- Each money item links to its source: a transaction's dialog, the Months tab for that month (budgets), the account, the recurring item.
- Filters: the kinds checkboxes gain the four; URL values `large,budgets,savings,recurring`.
- Settings → Money gains **Show on the timeline from** (`money.large_from_cents`, a money input); Settings → Day gains **Show money in the daily view**.

### 5.3 The AI companion

`what_changed` facts take timeline items (V1.4.0 design §4.3). Money items are included with one sentence each through `factText`, e.g. *"Mar 2026: Rent went from $1,200 to $1,300 a month."* Records stay excluded (V1.4.0 design §6a).

## 6. Testing

- **Migration 10 → 11** and triggers: insert, update, delete, rename of a category and an account.
- **`amountQuery`:** accepted and refused forms.
- **Search repository:** each money type by text and by amount; filters (date applies to transactions only; category and tag drop money); browse by type; deleted records absent; archived accounts marked.
- **`moneyMoments`:** large (threshold, transfers and recurring excluded); budgets (over, back, current month excluded, carry-over); paid off; net worth levels (first time only, no drops, starting value); recurring started, stopped, changed (stable runs only; varying amounts no change).
- **Daily view:** section shown or hidden (no account, setting off); totals; folding after 5; Record and Skip; Add with the date; re-render only on that date's money.
- **Timeline:** the new kinds render and filter; URL round trip; links open the right place.
- **AI:** a what-changed question gets money moment facts.
- **Perf:** NFR-61..63 with the money dataset (`seedMoney` extended to 5 years).
- **a11y:** axe on the daily view with the section, the search popover with money groups, the timeline with money items.

## 7. Open questions

- Whether optional portable settings need an export format bump (§2.2); the developer decides and records it.
