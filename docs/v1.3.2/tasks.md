# Life DB V1.3.2 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V1.3.1's numbering and are ordered by dependency. Each one ends with a **✅ Done when** check.

## Release plan

V1.3.2 ships as **app version 1.3.2** through the updater. It has a data migration (schema version 8, `0008_savings_debt.sql`, with table rebuilds) and export format 6. It completes Money.

| Phases | Contents |
| --- | --- |
| 63 | Data: migration with rebuilds, types, repositories, export |
| 64 | Rules: payoff, net worth, account goals |
| 65 | Recurring transfers and debt UI |
| 66 | Net worth and savings goals UI |
| 67 | Release |

---

## Phase 63 — Data

- [x] 63.1 `migrate.ts` `foreignKeysOff` flag: pragma off before the transaction, `foreign_key_check` inside, on again after, whatever happens. Tests, including a failing migration. [NFR-47, DIST-3]
- [x] 63.2 `0008_savings_debt.sql`: rebuild `accounts` (loan, mortgage, `apr_bps`, `monthly_payment_cents`) and `recurring_items` (transfer, `to_account_id`); `goal_accounts`. Migration test 7 → 8 on a populated database. [DEBT-1, DEBT-2, MNY-20, SAV-1, NFR-47] *(Also rebuilds `transactions`: its check forbade a transfer with a `recurring_id`, so a recorded recurring transfer couldn't keep its link.)*
- [x] 63.3 Types, zod schemas, repositories: debt fields, recurring transfer record, `monthEnds`, `dailyChanges`, goal account links mapped to `'account'`, usage counting goals, no GOAL-8 points for account goals. Repository tests. [MNY-20, DEBT-2, NET-3, SAV-1, SAV-3, MNY-5]
- [x] 63.4 Export format 6, `upgradeFormat5To6`, merge remaps. Tests. [MNY-22, EXP-1, IMP-2]

**✅ Done when:** a 1.3.1 database migrates to schema 8 with every row and reference kept, and a failed migration leaves it at 7.

---

## Phase 64 — Rules

- [x] 64.1 `payoff.ts`: `payoff`, `withExtra`, payment source with recurring transfers. Unit tests to the cent. [DEBT-2..4, NFR-46]
- [x] 64.2 `netWorth.ts`: `netWorthByMonth`, `changes`. Unit tests. [NET-1, NET-3, NFR-46]
- [x] 64.3 `accountGoal.ts` and the `'account'` branch of `amountSeries`; pace for account goals. Unit tests. [SAV-1..3, NFR-46]
- [x] 64.4 Recurring transfers excluded from spending, income and committed; monthly equivalent for transfers. Unit tests. [MNY-21]

**✅ Done when:** every rule in design §3 has a passing unit test.

---

## Phase 65 — Recurring transfers and debt UI

- [x] 65.1 Recurring dialog and tab: transfer type, Transfers table and monthly line; Due list and record mode for transfers. [MNY-20, MNY-21, MNY-15..17]
- [x] 65.2 Account dialog: loan and mortgage, APR and monthly payment for debts; *owed* wording. [DEBT-1, DEBT-2, MNY-3]
- [x] 65.3 Account page Payoff section and *Pay more*, with every message. [DEBT-3, DEBT-4]
- [x] 65.4 Component tests and axe. [NFR-40]

**✅ Done when:** in the running app you can add a car loan with an APR, set up its payment as a recurring transfer, record it, and see its payoff date move with *Pay more*.

---

## Phase 66 — Net worth and savings goals UI

- [x] 66.1 Net worth tab after Budgets: totals, changes, chart with range and *Show as table*, assets and debts, debts list with *Debt-free by*. Overview total labelled Net worth. [NET-1, NET-2, DEBT-5, MNY-1]
- [x] 66.2 Goal form and page: Account balance mode, accounts, target, amount and pace; disabled with no accounts. [SAV-1..3, GOAL-4]
- [x] 66.3 Overview Savings goals section; account page *Goals counting this account*; archive warning. [SAV-4, MNY-5]
- [x] 66.4 Component tests and axe; perf tests on the dataset (loans, goals and transfers added to `tests/fixtures/seed.ts`). [NFR-45]

**✅ Done when:** with the seeded dataset, the Net worth tab shows 8 years of month-end net worth and every debt's payoff, and an emergency fund goal follows its savings account with a pace verdict.

---

## Phase 67 — V1.3.2 release

- [x] 67.1 Version 1.3.2 and `RELEASE_NOTES.md` in the dev PR; an upgrade test from 1.3.1 (schema 7 → 8, data kept); the merge to `main` releases it (`docs/RELEASING.md`). [DIST-2, DIST-3] *(Published 2026-12-27 as v1.3.2 by the automatic release workflow on the merge of #169.)*

**✅ Done when:** 1.3.2 is published.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Recurring transfers | MNY-20, MNY-21 | 63, 64, 65 |
| Savings goals | SAV-1..4 | 63, 64, 66 |
| Debt | DEBT-1..5 | 63, 64, 65, 66 |
| Net worth | NET-1..3 | 63, 64, 66 |
| Export and import | MNY-22 | 63 |
| Changed earlier requirements | MNY-1, MNY-3, MNY-5, MNY-15..17, GOAL-4, EXP-1, IMP-2 | 63, 65, 66 |
| Non-functional | NFR-45..47 (plus earlier NFRs) | 63–66 |
