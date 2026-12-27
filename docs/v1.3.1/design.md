# Life DB V1.3.1 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V1.3.0 design](../v1.3.0/design.md) (Money tables, repositories, `money.ts`, `recurring.ts`, export format 4)

## 1. Overview

```text
/money?tab=budgets   BudgetsTab   month picker ‹ Dec 2026 › · committed · total · categories · not budgeted
/money (Overview)    BudgetsSummary
  BudgetDialog · over-budget toast (TransactionDialog) · badge (Navigation)
        │
  src/features/money/   useBudgets(month) · budgetText.ts
        │
  src/domain/services/budgets.ts   (pure, NFR-43)
    amountFor · budgetMonths (carry-over chain) · status · committed · overBudgets
        │
  BudgetRepository: list · months · set · remove · spent(from, to)   ← one GROUP BY (NFR-42)
        │
  migration 0007_budgets.sql (schema version 7) · export format 5
```

No Rust change.

## 2. Data

### 2.1 Schema (migration `0007_budgets.sql`)

```sql
-- Budgets (V1.3.1, design §2.1). A budget is a category (or the total) with amounts by month.

CREATE TABLE budgets (
  id          TEXT PRIMARY KEY,                    -- naturalId('budget', category_id ?? 'total')
  category_id TEXT REFERENCES money_categories(id), -- NULL = the total budget (BUD-2)
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE UNIQUE INDEX ux_budgets_category ON budgets(COALESCE(category_id, 'total'))
  WHERE deleted_at IS NULL;

CREATE TABLE budget_months (
  id           TEXT PRIMARY KEY,                   -- naturalId('budget_month', budget_id, from_month)
  budget_id    TEXT NOT NULL REFERENCES budgets(id),
  from_month   TEXT NOT NULL,                      -- 'YYYY-MM': applies from this month on (BUD-3)
  amount_cents INTEGER CHECK (amount_cents IS NULL OR amount_cents BETWEEN 1 AND 99999999999),
                                                   -- NULL = removed from this month on
  carry_over   INTEGER NOT NULL DEFAULT 0 CHECK (carry_over IN (0, 1)),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  deleted_at   TEXT
);
CREATE UNIQUE INDEX ux_budget_months ON budget_months(budget_id, from_month);
```

- **Natural IDs** (FC-5): a budget's ID comes from its category (or `'total'`), and a month row's from the budget and month, so the same budget set on two devices merges instead of duplicating. `NaturalIdKind` gains `'budget'` and `'budget_month'`. Setting a budget again after it was deleted revives the row (clears `deleted_at`).
- A change "from this month" **upserts** the row for that month, so changing a budget twice in one month leaves one row. Rows for later months than the changed one are left alone: a change from this month doesn't undo a change already planned for next month.
- Migration test 6 → 7: data unchanged, both tables present and empty.

### 2.2 Types and repository

```ts
interface Budget { id: UUID; categoryId: UUID | null; createdAt; updatedAt }
interface BudgetMonth { id: UUID; budgetId: UUID; fromMonth: ISOMonth; amountCents: Cents | null;
  carryOver: boolean; createdAt; updatedAt }

interface BudgetRepository {
  list(): Promise<Budget[]>;                               // live budgets
  months(): Promise<BudgetMonth[]>;                        // every live month row, all budgets (small)
  /** BUD-3, BUD-4: set from a month on; creates or revives the budget. */
  set(categoryId: UUID | null, fromMonth: ISOMonth, amountCents: Cents, carryOver: boolean): Promise<void>;
  /** BUD-3: removed from a month on (an amount_cents NULL row). */
  remove(categoryId: UUID | null, fromMonth: ISOMonth): Promise<void>;
  /** BUD-5: other spending per (expense category, month), uncategorized as null. One GROUP BY. */
  spent(from: ISOMonth, to: ISOMonth): Promise<{ categoryId: UUID | null; month: ISOMonth; cents: Cents }[]>;
}
```

- `spent` is `SELECT category_id, substr(date, 1, 7), SUM(amount_cents) FROM transactions WHERE type = 'expense' AND recurring_id IS NULL AND deleted_at IS NULL AND date BETWEEN … GROUP BY 1, 2`, on the existing date index. The total budget's spent is the sum over all categories.
- `MoneyCategoryRepository.remove` soft-deletes the category's budget and its month rows in the same SQL transaction (MNY-10 change, BUD-13).
- `usage`-style counts aren't needed: budgets have no dependents.

### 2.3 Export (format 5)

- `EXPORT_TABLES` adds `budgets` (`sql: 'budgets'`, ref `categoryId`) and `budgetMonths` (`sql: 'budget_months'`, ref `budgetId`, boolean `carryOver`), after `transactions`.
- `EXPORT_FORMAT = 5`; `upgradeFormat4To5(raw)` adds `budgets: []`, `budgetMonths: []`.
- Natural IDs make merges line up. A merged-in budget whose category was combined with the app's (V1.3.0 same-name rule) is remapped to the app's category, and its ID recomputed from it; if the app already has that budget, the newer month rows win per month, as other natural-ID rows do.

## 3. Domain (`src/domain/services/budgets.ts`)

```ts
amountFor(rows: BudgetMonth[], month: ISOMonth): { amountCents: Cents; carryOver: boolean } | null
budgetMonths(rows: BudgetMonth[], spentByMonth: Map<ISOMonth, Cents>, upTo: ISOMonth): Map<ISOMonth, BudgetMonthState>
status(state: BudgetMonthState): 'on_track' | 'near' | 'over'
committed(month: ISOMonth, today: ISODate, monthTotals, recurringItems): { income; recurring; stillDue; leftAfterRecurring }
overBudgets(budgets, rows, spent, month): UUID[]          // BUD-12, BUD-11

type BudgetMonthState = { amountCents: Cents; carryOver: Cents; available: Cents; spent: Cents; left: Cents };
```

- **`amountFor`** takes the row with the latest `fromMonth ≤ month`; `null` when there's none or its amount is null (removed).
- **`budgetMonths`** walks the months from the budget's first row to `upTo`, applying BUD-6: carry-over is the previous month's `left` when both months have the budget and carry over on, else 0. At most ~100 months per budget, so it's cheap to compute from the start every time; no carry-over is stored.
- **`status`**: `over` when `spent > available`, or `available ≤ 0` and (`spent > 0` or `available < 0`); `near` when `spent ≥ 0.8 × available`; else `on_track`. Integer math: `spent * 5 >= available * 4`.
- **`committed`**: income from `monthTotals`. `stillDue` (current month only) sums the usual amounts of each live expense item's occurrences that fall in this month: from the later of `next_due` and the month's 1st, to its last day, using `recurring.ts`. Occurrences missed in earlier months aren't counted. `recurring` is the month's recorded recurring expenses **plus** `stillDue`, so `leftAfterRecurring = income − recurring` (BUD-8: 4,800 − 2,180 = 2,620, of which 45 still due).
- **`overBudgets`** for the toast and the badge: the budgets whose status is `over` in the month.

## 4. UI (`src/features/money/`)

### 4.1 Budgets tab

```text
‹  December 2026  ›                                                  [ + Set budget ]

Income $4,800.00 · recurring $2,180.00 (of which $45.00 still due) · left after recurring $2,620.00
Budgets count other spending only. Recurring expenses are shown above.

Total budget        $1,935.42 of $2,500.00     $564.58 left     ██████████░░░░   ● On track
Groceries             $512.40 of $600.00        $87.60 left     █████████████░   ▲ Near limit
Dining out            $262.40 of $250.00   over by $12.40       ██████████████   ✕ Over
Shopping               $80.00 of $300.00       $220.00 left     ███░░░░░░░░░░░   ● On track
                       (including $100.00 carried over)

Not budgeted
Transport             $140.00                                                [ Set budget ]
Uncategorized          $44.00
```

- The month picker goes from the first month with a budget row to next month; the month is in the URL (`?tab=budgets&month=2026-12`).
- Each budget row is a button opening the dialog; its accessible name reads the whole row. Bars are `aria-hidden`.
- The hint about category budgets exceeding the total (BUD-2) appears under the total's row when it applies.
- *Uncategorized* is listed under Not budgeted without a *Set budget* button (BUD-1).

### 4.2 Overview section

```text
Budgets · December                                         See all budgets →
  Total budget   $564.58 left of $2,500.00       ● On track
  Dining out     over by $12.40                  ✕ Over
  Groceries      $87.60 left of $600.00          ▲ Near limit
```

Hidden when no budget is set. When every category budget is on track, the last line is *"All other budgets on track"*.

### 4.3 Budget dialog

```text
Set budget
For         [ Dining out      ▾ ]       (All spending, or an expense category without a budget)
Amount      [ $ 250.00          ]
[x] Carry over: add what's left to next month, take overspending from it
Starts      ( • This month ) ( Next month )
                                    [ Remove budget ]   [ Cancel ]  [ Save ]
```

- "This month" and "Next month" are relative to the month shown on the tab when it's the current or next month; from a past month the dialog opens read-only with a note: *"Past months keep the budgets they had. Change budgets from this month on."* and a button to jump to the current month.
- *Remove budget* asks: *"Remove the Dining out budget from December 2026 on? Earlier months keep it."*

### 4.4 Toast and badge

- `TransactionDialog`'s save (create, edit, delete, record) computes `overBudgets` for the affected months (the transaction's month, and its old month on edit) before and after, from the refreshed `spent` query, and shows one toast for budgets that became over (BUD-11). This runs after the saved row is in the cache, so it costs one small query (NFR-42).
- `useMoneyBadge()` replaces `useMoneyDue()` in `Navigation.tsx`: `{ due, over }`. The *Money* badge shows `due + over`; the label joins the non-zero parts ("2 recurring items due, 1 budget over"); the menu button adds both to the duties count (§5 of requirements).

## 5. Testing

- **`budgets.test.ts`:** `amountFor` (before the first row, after a change, removed, removed then set again); carry-over chains (underspend, overspend, negative available, a gap breaks the chain, carry over turned off then on); `status` at 79.99%, 80%, 100%, 100.01%, available 0 and negative; `committed` with still-due occurrences in the current month only; `overBudgets`.
- **Repository:** `set` upserts, revives a deleted budget, keeps a later month's row; `remove` writes a null row; `spent` excludes recurring, incomes, transfers and deleted rows, groups uncategorized; deleting a category deletes its budget.
- **Migration 6 → 7; export format 5** round trip, `upgradeFormat4To5`, merge with natural IDs and a combined category.
- **Components (jsdom + axe):** empty state; setting a category and total budget; this month vs next month; the carry-over line; statuses in words; Not budgeted with *Set budget*; past months read-only; the Overview section; the toast when an expense goes over (and none when already over); the badge count and label; the over-total hint.
- **Perf:** NFR-42 on the dataset with 40 budgets.

## 6. Open questions

None blocking. Decided while writing:

- **Past months are read-only.** Budgets change from this month or next month on, so history stays what it was.
- **The total budget counts budgeted categories too**, so it's a cap on all other spending, not "everything else".
- **Uncategorized can't have a budget**: give those expenses a category instead.
