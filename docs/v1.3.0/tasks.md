# Life DB V1.3.0 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V1.2.6's numbering and are ordered by dependency. Each one ends with a **✅ Done when** check.

## Release plan

V1.3.0 ships as **app version 1.3.0** through the updater. It has a data migration (schema version 6, `0006_money.sql`) and export format 4. It starts Money; budgets (V1.3.1) and savings, debt and net worth (V1.3.2) follow.

| Phases | Contents |
| --- | --- |
| 53 | Money data: migration, types, repositories |
| 54 | Money rules: amounts, balances, totals, recurring schedules |
| 55 | Export and import |
| 56 | Accounts and transactions UI |
| 57 | Recurring items UI |
| 58 | Income and expenses UI |
| 59 | Release |

---

## Phase 53 — Money data

- [x] 53.1 `0006_money.sql`: `accounts`, `money_categories`, `recurring_items`, `transactions` with their CHECKs and indexes; the 13 default spending categories with `DEFAULT_MONEY_CATEGORY_IDS`. Migration test 5 → 6. [MNY-3, MNY-6, MNY-10, MNY-15, DIST-3]
- [x] 53.2 Types and zod schemas: `Cents`, `Account`, `MoneyCategory`, `RecurringItem`, `Transaction`, inputs (amount range, date not after today, transfer rules, category and recurring item kind match type, name and note lengths). Unit tests. [MNY-3, MNY-6, MNY-10, MNY-15, NFR-39]
- [x] 53.3 `AccountRepository` and `MoneyCategoryRepository`: CRUD, reorder, archive/restore, unique names, `remove` refused for an account used by transactions or recurring items, category delete clearing its transactions, `usage`. Repository tests. [MNY-3, MNY-5, MNY-10]
- [x] 53.4 `TransactionRepository`: CRUD, `list` with filters (spending included) and paging, `balances`, `monthTotals` with recurring and other, `categoryTotals`, `recurringTotals`, `forAccount` with running balance, `firstDate`. Repository tests. [MNY-4, MNY-6, MNY-8, MNY-9, MNY-11, MNY-12, MNY-18, NFR-38]
- [x] 53.5 `RecurringItemRepository`: CRUD, stop/resume, soft delete keeping links, `usage`, guarded `record` (insert and advance in one transaction) and `skip`, `StaleOccurrenceError`. Repository tests. [MNY-15..17]

**✅ Done when:** a test database at schema 6 holds accounts, categories, recurring items and transactions, and the repositories return balances and totals from SQL.

---

## Phase 54 — Money rules

- [x] 54.1 `money.ts`: `parseAmount`, `formatAmount`, `formatPlainAmount`, `signedCents`, `balanceOf`, `monthNet`, `withShares`. Unit tests, including exact sums and the limits. [MNY-4, MNY-6, MNY-12, NFR-39, NFR-41]
- [x] 54.2 `balances()` checked against `balanceOf` on random data (opening dates, transfers, credit cards). [MNY-4, NFR-39]
- [x] 54.3 `recurring.ts`: occurrences from the anchor (31st, Feb 29, weekly), `nextOnOrAfter`, `after`, `dueOccurrences` with the 99 cap, `dueList`, `monthlyEquivalent`, `scheduleText`. Unit tests. [MNY-15..17, NFR-41]

**✅ Done when:** every rule in design §3 and §3.1 has a passing unit test, and the SQL balances match the reference rule.

---

## Phase 55 — Export and import

- [x] 55.1 Export format 4: `accounts`, `moneyCategories`, `recurringItems`, `transactions` in `EXPORT_TABLES`; tombstones keep refs only; `upgradeFormat3To4`; import preview counts. Round-trip, upgrade and merge tests. [MNY-13, EXP-1, IMP-2]
- [x] 55.2 `transactionsCsv` (with the `recurring` column) and the *Transactions (CSV)* export option with a date range and the unencrypted warning. Unit and component tests. [MNY-14]

**✅ Done when:** exporting and importing into an empty app brings Money back unchanged, a format 3 file still imports, and the CSV opens in a spreadsheet with the right signs.

---

## Phase 56 — Accounts and transactions UI

- [x] 56.1 Navigation: the Money group with *Money* (`$`) between Write and Review, in the sidebar and the drawer; `/money` and `/money/accounts/:id` routes. [MNY-2, NAV-9]
- [x] 56.2 Money hooks (TanStack Query, `['money']` keys) with ordered writes and saved-row updates through `queuedWrites.ts`. [MNY-8, SAVE-2..4]
- [x] 56.3 Account dialog and account page: add, edit, archive/restore, delete only when empty, running balance. [MNY-3, MNY-4, MNY-5]
- [x] 56.4 Transaction dialog: types, amount parsing, date limit, from/to, category by kind, recurring item picker, last type and account remembered, *Save and add another*, edit and delete. [MNY-6, MNY-7, MNY-8, MNY-19]
- [x] 56.5 Money page with tabs in the URL; Overview: accounts with balances, *owed*, total, archived folded, this month's income, expenses (recurring and other) and net, latest 10; empty state. [MNY-1, MNY-4, MNY-18]
- [x] 56.6 Transactions tab: month headings, signed amounts, *Recurring* markers, filters in the URL (spending included), debounced text, *Show more*, empty states. [MNY-9, MNY-18]
- [x] 56.7 Component tests and axe for the above. [NFR-40]

**✅ Done when:** in the running app you can add accounts, add expenses, incomes and transfers, see balances and the total change, filter the transaction list, and archive or delete accounts.

---

## Phase 57 — Recurring items UI

- [x] 57.1 Recurring tab and recurring dialog: tables per type, schedule in words, next due, monthly equivalents, *Next due* editing, stop/resume, delete with the usage count, empty state, reorder. [MNY-15, MNY-16]
- [x] 57.2 Due list on the Overview: overdue with Record and Skip, *+N more due*, coming up with Record; record mode in the transaction dialog; stale-occurrence handling and toasts. [MNY-17]
- [x] 57.3 Due badge on *Money* and on the menu button with its label. [MNY-17, NAV-7]
- [x] 57.4 Component tests and axe for the above. [NFR-40]

**✅ Done when:** in the running app you can add rent and a subscription, see them due on the Overview, record one with a changed amount, skip the other, and see the badge count go down.

---

## Phase 58 — Income and expenses UI

- [x] 58.1 Months tab: the last 12 months' income, expenses split into recurring and other, and net, the selected month in the URL. [MNY-11, MNY-18]
- [x] 58.2 Month breakdown: recurring by item and other spending, then expenses and incomes by category, shares, text bars, links to the filtered Transactions tab. [MNY-12, MNY-18, NFR-40]
- [x] 58.3 *Manage categories* dialog: add, rename, reorder, archive/restore, delete with the usage count. [MNY-10]
- [x] 58.4 Component tests and axe. Perf tests on the Money dataset (added to `tests/fixtures/seed.ts`): Overview (due items included), Months and the first 100 transactions under 300 ms, a filter change under 200 ms, totals after a save under 100 ms. [NFR-38, NFR-40]

**✅ Done when:** with the seeded Money dataset, the Months tab shows a year of income and expenses with recurring and other apart, each month's breakdown, and every NFR-38 limit passes.

---

## Phase 59 — V1.3.0 release

- [x] 59.1 Version 1.3.0 and `RELEASE_NOTES.md` in the dev PR; an upgrade test from 1.2.6 (schema 5 → 6, data kept); the merge to `main` releases it (`docs/RELEASING.md`). [DIST-2, DIST-3] *(Published 2026-12-27 as v1.3.0 by the automatic release workflow on the merge of #154.)*

**✅ Done when:** 1.3.0 is published.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Money page and navigation | MNY-1, MNY-2 | 56 |
| Accounts | MNY-3..5 | 53, 54, 56 |
| Transactions | MNY-6..9 | 53, 54, 56 |
| Spending categories | MNY-10 | 53, 58 |
| Income and expenses | MNY-11, MNY-12 | 53, 54, 58 |
| Export and import | MNY-13, MNY-14 | 55 |
| Recurring items | MNY-15..17 | 53, 54, 57 |
| Recurring and other spending | MNY-18, MNY-19 | 53, 56, 58 |
| Changed earlier requirements | NAV-7, NAV-9, EXP-1, IMP-2 | 55, 56, 57 |
| Non-functional | NFR-38..41 (plus earlier NFRs) | 53–58 |
