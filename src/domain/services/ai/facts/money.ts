import type { DateRange } from '../../../repositories';
import type { ISOMonth, MoneyCategory } from '../../../types';
import { budgetsIn, firstMonth } from '../../budgets';
import { addMonths, endOfMonth, monthOf, startOfMonth } from '../../dates';
import { withShares } from '../../money';
import { changes, netWorthByMonth } from '../../netWorth';
import type { ResolvedQuestion } from '../resolve';
import { accountLink, moneyLink, type CompanionRepositories, type Fact, type FactContext } from './types';

/** Money questions look at no more than this many months. */
export const MAX_MONEY_MONTHS = 12;
/** Top spending categories given for a month. */
export const TOP_CATEGORIES = 5;

/** The months of a range, newest first, at most {@link MAX_MONEY_MONTHS}. */
export function monthsOf(range: DateRange): ISOMonth[] {
  const out: ISOMonth[] = [];
  for (
    let m = monthOf(range.to);
    m >= monthOf(range.from) && out.length < MAX_MONEY_MONTHS;
    m = addMonths(m, -1)
  )
    out.push(m);
  return out;
}

/**
 * Money questions (AI-10): each month's totals (MNY), the spending categories (the top ones of
 * the latest month, or the named ones in each month), the latest month's budgets (BUD), net
 * worth and its change (NET), and named accounts' balances. The same functions as the Money
 * page, so the numbers agree.
 */
export async function moneyFacts(
  repos: CompanionRepositories,
  q: ResolvedQuestion,
  ctx: FactContext,
): Promise<Fact[]> {
  const [accounts, first] = await Promise.all([
    repos.accounts.list({ includeArchived: true }),
    repos.transactions.firstDate(),
  ]);
  const range: DateRange = { from: q.period.from ?? first ?? ctx.today, to: q.period.to };
  if (!accounts.length) return [{ kind: 'nothing', about: 'money', range, link: '/money' }];

  const months = monthsOf(range);
  const latest = months[0]!;
  const oldest = months.at(-1)!;
  const [totals, categories, balances] = await Promise.all([
    repos.transactions.monthTotals(oldest, latest),
    repos.moneyCategories.list({ includeArchived: true }),
    repos.accounts.balances(),
  ]);
  const catById = new Map<string, Pick<MoneyCategory, 'id' | 'name'>>(
    categories.map((c) => [c.id, { id: c.id, name: c.name }]),
  );
  const facts: Fact[] = [];

  // Named accounts first: the question is about them.
  for (const id of q.accountIds) {
    const a = accounts.find((x) => x.id === id);
    if (a)
      facts.push({
        kind: 'account',
        account: { id: a.id, name: a.name, kind: a.kind },
        balance: balances.get(a.id) ?? 0,
        link: accountLink(a.id),
      });
  }

  // Each month's totals; the latest comes first, older ones go last (the 20-fact cap cuts there).
  const monthFacts: Fact[] = [];
  for (const m of months) {
    const t = totals.find((x) => x.month === m);
    if (!t) continue;
    const partial =
      (m === monthOf(range.from) && range.from > startOfMonth(range.from)) ||
      (m === monthOf(range.to) && range.to < endOfMonth(range.to));
    monthFacts.push({ kind: 'money_month', totals: t, partial, link: moneyLink('months', m) });
  }
  if (monthFacts[0]?.kind === 'money_month' && monthFacts[0].totals.month === latest)
    facts.push(monthFacts.shift()!);

  const named = new Set(q.categoryIds);
  for (const m of named.size ? months : [latest]) {
    const expenses = (await repos.transactions.categoryTotals(m)).filter((c) => c.kind === 'expense');
    const shared = withShares(expenses);
    const shown = named.size
      ? shared.filter((c) => c.categoryId !== null && named.has(c.categoryId))
      : shared.slice(0, TOP_CATEGORIES);
    for (const c of shown)
      facts.push({
        kind: 'category',
        month: m,
        category: c.categoryId === null ? null : (catById.get(c.categoryId) ?? null),
        cents: c.cents,
        share: c.share,
        link: moneyLink('months', m),
      });
  }

  // Budgets in the latest month: spending loads from the first budget month, for carry-over.
  const [budgets, rows] = await Promise.all([repos.budgets.list(), repos.budgets.months()]);
  const firstBudget = firstMonth(rows);
  if (budgets.length && firstBudget !== null && firstBudget <= latest) {
    const spent = await repos.budgets.spent(firstBudget, latest);
    const states = budgetsIn(budgets, rows, spent, latest)
      .filter((b) => !named.size || (b.budget.categoryId !== null && named.has(b.budget.categoryId)))
      .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);
    for (const b of states)
      facts.push({
        kind: 'budget',
        month: latest,
        category: b.budget.categoryId === null ? null : (catById.get(b.budget.categoryId) ?? null),
        state: b.state,
        status: b.status,
        link: moneyLink('budgets', latest),
      });
  }

  // Net worth now and its change, as the Net worth tab shows them.
  const current = monthOf(ctx.today);
  const firstAccount = accounts.reduce(
    (min, a) => (monthOf(a.openingDate) < min ? monthOf(a.openingDate) : min),
    current,
  );
  const lastMonth = addMonths(current, -1);
  const ends = firstAccount <= lastMonth ? await repos.accounts.monthEnds(firstAccount, lastMonth) : [];
  const series = netWorthByMonth(accounts, ends, ctx.today, balances);
  const change = changes(series);
  if (change) facts.push({ kind: 'net_worth', now: series.at(-1)!, change, link: moneyLink('networth') });

  return [...facts, ...monthFacts];
}

const STATUS_ORDER = { over: 0, near: 1, on_track: 2 } as const;
