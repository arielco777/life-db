import type { SqlDriver, SqlStatement } from '@/data/driver';
import { entryId } from '@/data/sqlite/repositories/entries';
import { naturalId, newId } from '@/domain/ids';
import { toISODate } from '@/domain/services/clock';
import { addMonths as addMonthsIso } from '@/domain/services/dates';
import type { HabitType } from '@/domain/types';

export interface SeedOptions {
  years?: number;
  habits?: number;
  journalEntries?: number;
  goals?: number;
  /**
   * Numeric goals, added after the others, with weekly progress history. Only the goal pace
   * measurements use them (NFR-30); NFR-1's dataset has none.
   */
  goalsWithHistory?: number;
  /** Years of history each of those has. */
  goalHistoryYears?: number;
  /**
   * Extra active goals, each linked to 2 habits, for the daily view's goals section (NFR-33).
   * Independent of `goalsWithHistory`; NFR-1's dataset has none.
   */
  manyLinkedGoals?: number;
  lifeEvents?: number;
  /** Last day of generated data. */
  endDate?: string;
  seed?: number;
}

/** Small deterministic PRNG (mulberry32) so fixtures are reproducible. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const addDaysIso = (d: string, n: number) => {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

const WORDS =
  'today felt calm busy tired happy stressed money work family friends walk coffee sleep read french recipe project run gym rain sun meeting call dinner book music trip'.split(
    ' ',
  );

/**
 * Inserts a multi-year synthetic dataset straight through SQL (fast), for NFR-1 performance checks.
 * Default: 5 years × 30 habits (~55k entries), 3,000 journal entries, 60 goals (5 milestones,
 * 2 linked habits and 3 months each) and 300 life events. `goalsWithHistory` adds active numeric
 * goals with `goalHistoryYears` of weekly progress history and 2 linked habits each (V2.2, NFR-30);
 * `manyLinkedGoals` adds active goals linked to 2 habits each (V1.2.4, NFR-33).
 */
export async function seedLargeDataset(db: SqlDriver, opts: SeedOptions = {}) {
  const {
    years = 5,
    habits = 30,
    journalEntries = 3000,
    goals = 60,
    goalsWithHistory = 0,
    goalHistoryYears = 3,
    manyLinkedGoals = 0,
    lifeEvents = 300,
    endDate = '2026-08-31',
    seed = 42,
  } = opts;
  const rand = rng(seed);
  const end = new Date(`${endDate}T12:00:00`);
  const start = new Date(end);
  start.setFullYear(start.getFullYear() - years);
  const days: string[] = [];
  for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) days.push(toISODate(d));

  const now = '2026-08-31T12:00:00.000Z';
  const types: HabitType[] = ['boolean', 'number', 'duration', 'rating'];
  const habitRows = Array.from({ length: habits }, (_, i) => ({
    id: newId(),
    type: types[i % 4]!,
    name: `Habit ${i + 1}`,
  }));

  const stmts: SqlStatement[] = habitRows.map((h, i) => ({
    sql: `INSERT INTO habits (id, name, type, unit, rating_min, rating_max, start_date, sort_order, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [
      h.id,
      h.name,
      h.type,
      h.type === 'number' ? 'units' : null,
      h.type === 'rating' ? 1 : null,
      h.type === 'rating' ? 10 : null,
      days[0]!,
      i + 1,
      now,
      now,
    ],
  }));
  await db.transaction(stmts);

  let entryCount = 0;
  for (let i = 0; i < days.length; i += 60) {
    const batch: SqlStatement[] = [];
    for (const date of days.slice(i, i + 60)) {
      for (const h of habitRows) {
        if (rand() < 0.3) continue; // ~70% logged
        const value =
          h.type === 'boolean'
            ? 1
            : h.type === 'number'
              ? Math.round(rand() * 50) / 10
              : h.type === 'duration'
                ? Math.floor(rand() * 90)
                : 1 + Math.floor(rand() * 10);
        batch.push({
          sql: 'INSERT INTO habit_entries (id, habit_id, date, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
          params: [entryId(h.id, date), h.id, date, value, now, now],
        });
      }
    }
    entryCount += batch.length;
    await db.transaction(batch);
  }

  for (let i = 0; i < journalEntries; i += 500) {
    const batch: SqlStatement[] = [];
    for (let j = i; j < Math.min(i + 500, journalEntries); j++) {
      const date = days[Math.floor(rand() * days.length)]!;
      const body = Array.from(
        { length: 20 + Math.floor(rand() * 200) },
        () => WORDS[Math.floor(rand() * WORDS.length)],
      ).join(' ');
      batch.push({
        sql: 'INSERT INTO journal_entries (id, entry_date, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        params: [newId(), date, body, now, now],
      });
    }
    await db.transaction(batch);
  }

  // Goals and events come last, so the habits, entries and journal above stay the same as before.
  const statuses = ['active', 'active', 'active', 'not_started', 'paused', 'completed', 'abandoned'];
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
  const recentMonths = [...new Set(days.slice(-365).map((d) => d.slice(0, 7)))];
  const goalStmts: SqlStatement[] = [];
  for (let g = 0; g < goals; g++) {
    const id = newId();
    const status = pick(statuses);
    const startDate = days[Math.floor(rand() * (days.length - 200))]!;
    goalStmts.push({
      sql: `INSERT INTO goals (id, title, description, status, start_date, target_date, completed_at, sort_order, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        id,
        `Goal ${g + 1} ${pick(WORDS)}`,
        Array.from({ length: 10 }, () => pick(WORDS)).join(' '),
        status,
        startDate,
        days[days.indexOf(startDate) + 180] ?? null,
        status === 'completed' ? days[days.indexOf(startDate) + 120]! : null,
        g + 1,
        now,
        now,
      ],
    });
    for (let m = 0; m < 5; m++) {
      goalStmts.push({
        sql: `INSERT INTO goal_milestones (id, goal_id, title, completed_at, sort_order, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [
          newId(),
          id,
          `Milestone ${m + 1} ${pick(WORDS)}`,
          rand() < 0.4 ? startDate : null,
          m + 1,
          now,
          now,
        ],
      });
    }
    for (const h of [habitRows[g % habitRows.length]!, habitRows[(g * 7 + 3) % habitRows.length]!]) {
      goalStmts.push({
        sql: 'INSERT OR IGNORE INTO goal_habits (id, goal_id, habit_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        params: [naturalId('goal_habit', id, h.id), id, h.id, now, now],
      });
    }
    for (const month of new Set([pick(recentMonths), pick(recentMonths), pick(recentMonths)])) {
      goalStmts.push({
        sql: 'INSERT INTO goal_months (id, goal_id, month, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        params: [naturalId('goal_month', id, month), id, month, now, now],
      });
    }
  }
  for (let e = 0; e < lifeEvents; e++) {
    const startIdx = Math.floor(rand() * (days.length - 14));
    const length = rand() < 0.3 ? 1 + Math.floor(rand() * 13) : 0;
    goalStmts.push({
      sql: `INSERT INTO life_events (id, name, description, start_date, end_date, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      params: [
        newId(),
        `Event ${e + 1} ${pick(WORDS)}`,
        Array.from({ length: 8 }, () => pick(WORDS)).join(' '),
        days[startIdx]!,
        length ? days[startIdx + length]! : null,
        now,
        now,
      ],
    });
  }
  await db.transaction(goalStmts);

  // V2.2 (NFR-30): numeric goals with history, after everything else so the data above is
  // unchanged. Deterministic values, no draws from `rand`.
  const historyStmts: SqlStatement[] = [];
  const historyDays = days.slice(-(goalHistoryYears * 365));
  const lastDay = days.at(-1)!;
  for (let g = 0; g < goalsWithHistory; g++) {
    const id = newId();
    const weeks = historyDays.filter((_, i) => i % 7 === 0);
    const target = 200 + g * 10;
    const current = Math.round(target * (0.3 + (g % 7) / 10));
    historyStmts.push({
      sql: `INSERT INTO goals (id, title, status, progress_mode, progress_current, progress_target, progress_unit,
                               start_date, target_date, sort_order, created_at, updated_at)
            VALUES (?, ?, 'active', 'numeric', ?, ?, 'pages', ?, ?, ?, ?, ?)`,
      params: [
        id,
        `Paced goal ${g + 1}`,
        current,
        target,
        historyDays[0]!,
        addDaysIso(lastDay, 90 + g * 5),
        goals + g + 1,
        now,
        now,
      ],
    });
    weeks.forEach((date, w) => {
      historyStmts.push({
        sql: `INSERT INTO goal_progress (id, goal_id, mode, date, value, created_at, updated_at)
              VALUES (?, ?, 'numeric', ?, ?, ?, ?)`,
        params: [
          naturalId('goal_progress', id, 'numeric', date),
          id,
          date,
          Math.round((current * (w + 1)) / weeks.length),
          now,
          now,
        ],
      });
    });
    for (const h of [habitRows[g % habitRows.length]!, habitRows[(g * 3 + 1) % habitRows.length]!]) {
      historyStmts.push({
        sql: 'INSERT OR IGNORE INTO goal_habits (id, goal_id, habit_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        params: [naturalId('goal_habit', id, h.id), id, h.id, now, now],
      });
    }
  }
  for (let i = 0; i < historyStmts.length; i += 2000) await db.transaction(historyStmts.slice(i, i + 2000));

  // V1.2.4 (NFR-33): active goals linked to 2 habits each, so ~110 goals qualify on a day.
  // Deterministic: priorities cycle, every fourth goal is marked for the last month.
  const linkedStmts: SqlStatement[] = [];
  const priorities = ['high', 'medium', 'low'] as const;
  const lastMonth = lastDay.slice(0, 7);
  for (let g = 0; g < manyLinkedGoals; g++) {
    const id = newId();
    linkedStmts.push({
      sql: `INSERT INTO goals (id, title, status, priority, sort_order, created_at, updated_at)
            VALUES (?, ?, 'active', ?, ?, ?, ?)`,
      params: [id, `Linked goal ${g + 1}`, priorities[g % 3]!, goals + goalsWithHistory + g + 1, now, now],
    });
    for (const h of [habitRows[g % habitRows.length]!, habitRows[(g * 7 + 5) % habitRows.length]!]) {
      linkedStmts.push({
        sql: 'INSERT OR IGNORE INTO goal_habits (id, goal_id, habit_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        params: [naturalId('goal_habit', id, h.id), id, h.id, now, now],
      });
    }
    if (g % 4 === 0)
      linkedStmts.push({
        sql: 'INSERT INTO goal_months (id, goal_id, month, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        params: [naturalId('goal_month', id, lastMonth), id, lastMonth, now, now],
      });
  }
  if (linkedStmts.length) await db.transaction(linkedStmts);

  return {
    habitIds: habitRows.map((h) => h.id),
    days: days.length,
    entries: entryCount,
    journalEntries,
    goals,
    goalsWithHistory,
    manyLinkedGoals,
    lifeEvents,
  };
}

export interface MoneySeedOptions {
  transactions?: number;
  recurringItems?: number;
  years?: number;
  /** Last day of generated data. */
  endDate?: string;
  seed?: number;
  /** Budgets (V1.3.1, NFR-42): the total and category budgets, 8 years of amount changes. */
  budgets?: number;
  /** Loans (V1.3.2, NFR-45), opened 8 years before `endDate`, each paid monthly by transfer. */
  loans?: number;
  /** Savings goals (V1.3.2) over the 4 asset accounts. */
  savingsGoals?: number;
  /** Recurring transfers (V1.3.2), into savings and the loans. */
  recurringTransfers?: number;
}

/**
 * The Money dataset (V1.3.0, NFR-38): 5 accounts (one credit card), recurring items (a few
 * due on `endDate`, a few coming up), and by default 10,000 transactions over 5 years: about
 * 70% expenses, 20% incomes and 10% transfers, a sixth of the expenses linked to an item. Uses
 * the seeded spending categories, plus custom ones so there are enough for the budgets.
 *
 * Budgets (V1.3.1, NFR-42): by default 40, the total and 39 category budgets, each with an
 * amount change every quarter for 8 years up to the month after `endDate`; carry over on for
 * every other one.
 *
 * Savings and debt (V1.3.2, NFR-45): by default 3 loans with an APR and payment, opened 8 years
 * before `endDate` and paid every month by a transfer from the first account; 5 savings goals
 * over the 4 asset accounts; 10 recurring transfers.
 */
export async function seedMoney(db: SqlDriver, opts: MoneySeedOptions = {}) {
  const {
    transactions = 10_000,
    recurringItems = 20,
    years = 5,
    endDate = '2026-08-14',
    seed = 7,
    budgets = 40,
    loans = 3,
    savingsGoals = 5,
    recurringTransfers = 10,
  } = opts;
  const rand = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const now = '2026-08-14T12:00:00.000Z';
  const end = new Date(`${endDate}T12:00:00`);
  const start = new Date(end);
  start.setFullYear(start.getFullYear() - years);
  const days: string[] = [];
  for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) days.push(toISODate(d));

  const kinds = ['checking', 'savings', 'cash', 'credit_card', 'checking'] as const;
  const accounts = kinds.map((kind, i) => ({ id: newId(), kind, name: `Account ${i + 1}` }));
  const seeded = await db.query<{ n: number }>(
    "SELECT count(*) AS n FROM money_categories WHERE kind = 'expense'",
  );
  const extra = Math.max(0, budgets - 1 - seeded[0]!.n);
  if (extra > 0)
    await db.transaction(
      Array.from({ length: extra }, (_, i) => ({
        sql: `INSERT INTO money_categories (id, name, kind, sort_order, created_at, updated_at)
              VALUES (?, ?, 'expense', ?, ?, ?)`,
        params: [newId(), `Spending ${i + 1}`, 100 + i, now, now],
      })),
    );
  const expense = (
    await db.query<{ id: string }>("SELECT id FROM money_categories WHERE kind = 'expense'")
  ).map((r) => r.id);
  const income = (
    await db.query<{ id: string }>("SELECT id FROM money_categories WHERE kind = 'income'")
  ).map((r) => r.id);
  const stmts: SqlStatement[] = accounts.map((a, i) => ({
    sql: `INSERT INTO accounts (id, name, kind, opening_balance_cents, opening_date, sort_order, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [a.id, a.name, a.kind, a.kind === 'credit_card' ? -50000 : 500000, days[0]!, i + 1, now, now],
  }));
  const items: string[] = [];
  for (let i = 0; i < recurringItems; i++) {
    const id = newId();
    items.push(id);
    // Every fourth one is due today or earlier, every fourth from the second coming up.
    const next =
      i % 4 === 0
        ? addDaysIso(endDate, -(i % 9))
        : i % 4 === 1
          ? addDaysIso(endDate, 1 + (i % 6))
          : addDaysIso(endDate, 10 + i);
    stmts.push({
      sql: `INSERT INTO recurring_items (id, name, type, amount_cents, account_id, category_id, frequency, first_date,
                                         next_due, sort_order, created_at, updated_at)
            VALUES (?, ?, 'expense', ?, ?, ?, 'monthly', ?, ?, ?, ?, ?)`,
      params: [
        id,
        `Bill ${i + 1}`,
        1000 + i * 731,
        accounts[i % 2]!.id,
        pick(expense),
        next,
        next,
        i + 1,
        now,
        now,
      ],
    });
  }
  await db.transaction(stmts);

  for (let i = 0; i < transactions; i += 1000) {
    const batch: SqlStatement[] = [];
    for (let j = i; j < Math.min(i + 1000, transactions); j++) {
      const r = rand();
      const type = r < 0.7 ? 'expense' : r < 0.9 ? 'income' : 'transfer';
      const from = pick(accounts);
      const to = type === 'transfer' ? pick(accounts.filter((a) => a.id !== from.id)) : null;
      const category =
        type === 'expense' ? (rand() < 0.9 ? pick(expense) : null) : type === 'income' ? pick(income) : null;
      const recurring = type === 'expense' && rand() < 1 / 6 ? pick(items) : null;
      batch.push({
        sql: `INSERT INTO transactions (id, type, amount_cents, date, account_id, to_account_id, category_id, recurring_id,
                                        description, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          newId(),
          type,
          type === 'income' ? 100000 + Math.floor(rand() * 300000) : 100 + Math.floor(rand() * 20000),
          pick(days),
          from.id,
          to?.id ?? null,
          category,
          recurring,
          type === 'transfer' ? null : `${pick(WORDS)} ${pick(WORDS)}`,
          now,
          now,
        ],
      });
    }
    await db.transaction(batch);
  }

  const budgetRows: SqlStatement[] = [];
  const lastMonth = addMonthsIso(endDate.slice(0, 7), 1);
  const firstMonth = addMonthsIso(lastMonth, -8 * 12);
  for (let b = 0; b < budgets; b++) {
    const categoryId = b === 0 ? null : expense[b - 1]!;
    const id = naturalId('budget', categoryId ?? 'total');
    budgetRows.push({
      sql: 'INSERT INTO budgets (id, category_id, created_at, updated_at) VALUES (?, ?, ?, ?)',
      params: [id, categoryId, now, now],
    });
    for (let m = firstMonth, q = 0; m <= lastMonth; m = addMonthsIso(m, 3), q++)
      budgetRows.push({
        sql: `INSERT INTO budget_months (id, budget_id, from_month, amount_cents, carry_over, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [
          naturalId('budget_month', id, m),
          id,
          m,
          b === 0 ? 400000 + q * 1000 : 10000 + ((b * 7919 + q * 104729) % 90000),
          b % 2,
          now,
          now,
        ],
      });
  }
  if (budgetRows.length) await db.transaction(budgetRows);

  // Savings and debt (V1.3.2).
  const debt: SqlStatement[] = [];
  const loanIds: string[] = [];
  const loanStart = addMonthsIso(endDate.slice(0, 7), -8 * 12);
  for (let l = 0; l < loans; l++) {
    const id = newId();
    loanIds.push(id);
    debt.push({
      sql: `INSERT INTO accounts (id, name, kind, opening_balance_cents, opening_date, apr_bps, monthly_payment_cents,
                                  sort_order, created_at, updated_at)
            VALUES (?, ?, 'loan', ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        id,
        `Loan ${l + 1}`,
        -(3_000_000 + l * 2_000_000),
        `${loanStart}-01`,
        450 + l * 125,
        30000 + l * 15000,
        10 + l,
        now,
        now,
      ],
    });
    for (let m = addMonthsIso(loanStart, 1); m <= endDate.slice(0, 7); m = addMonthsIso(m, 1))
      debt.push({
        sql: `INSERT INTO transactions (id, type, amount_cents, date, account_id, to_account_id, created_at, updated_at)
              VALUES (?, 'transfer', ?, ?, ?, ?, ?, ?)`,
        params: [newId(), 30000 + l * 15000, `${m}-05`, accounts[0]!.id, id, now, now],
      });
  }
  const savingsTargets = [accounts[1]!, ...loanIds.map((id) => ({ id }))];
  for (let t = 0; t < recurringTransfers; t++) {
    const next = addDaysIso(endDate, 3 + t);
    debt.push({
      sql: `INSERT INTO recurring_items (id, name, type, amount_cents, account_id, to_account_id, frequency, first_date,
                                         next_due, sort_order, created_at, updated_at)
            VALUES (?, ?, 'transfer', ?, ?, ?, 'monthly', ?, ?, ?, ?, ?)`,
      params: [
        newId(),
        `Transfer ${t + 1}`,
        5000 + t * 1000,
        accounts[0]!.id,
        savingsTargets[t % savingsTargets.length]!.id,
        next,
        next,
        recurringItems + t + 1,
        now,
        now,
      ],
    });
  }
  const assets = accounts.filter((a) => a.kind !== 'credit_card');
  for (let g = 0; g < savingsGoals; g++) {
    const id = newId();
    debt.push({
      sql: `INSERT INTO goals (id, title, status, progress_mode, progress_target, progress_unit, start_date, target_date,
                               sort_order, created_at, updated_at)
            VALUES (?, ?, 'active', 'numeric', ?, '$', ?, ?, ?, ?, ?)`,
      params: [
        id,
        `Savings goal ${g + 1}`,
        50_000 + g * 25_000,
        addDaysIso(endDate, -365 * (g + 1)),
        addDaysIso(endDate, 365 * (g + 1)),
        1000 + g,
        now,
        now,
      ],
    });
    for (const a of [assets[g % assets.length]!, assets[(g + 1) % assets.length]!])
      debt.push({
        sql: 'INSERT INTO goal_accounts (id, goal_id, account_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        params: [naturalId('goal_account', id, a.id), id, a.id, now, now],
      });
  }
  if (debt.length) await db.transaction(debt);
  return { accountIds: accounts.map((a) => a.id), recurringItems: items.length, transactions };
}
