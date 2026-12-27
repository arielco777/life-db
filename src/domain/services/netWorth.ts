import { isDebtKind, type Account, type Cents, type ISODate, type ISOMonth, type UUID } from '../types';
import { addMonths, monthOf } from './dates';

/**
 * Net worth (V1.3.2 design §3.2, NET-1..3): the sum of every account's balance, debts counting
 * as negative while owed. Plain data in whole cents (NFR-46).
 */

export interface NetWorthPoint {
  month: ISOMonth;
  netWorth: Cents;
  /** Positive balances, whatever the kind (a debt in credit counts here). */
  assets: Cents;
  /** Negative balances, as a positive number. */
  owed: Cents;
}

/** NET-1: net worth, assets and owed from balances (archived accounts included). */
export function netWorthOf(balances: Iterable<Cents>): Omit<NetWorthPoint, 'month'> {
  let assets = 0;
  let owed = 0;
  for (const b of balances) {
    if (b >= 0) assets += b;
    else owed -= b;
  }
  return { netWorth: assets - owed, assets, owed };
}

/**
 * NET-3: net worth at the end of each month, from the first account's starting month to the
 * current month (today's balances). An account counts from the month of its starting date.
 */
export function netWorthByMonth(
  accounts: readonly Pick<Account, 'id' | 'openingDate'>[],
  monthEnds: readonly { accountId: UUID; month: ISOMonth; balance: Cents }[],
  today: ISODate,
  balancesNow: ReadonlyMap<UUID, Cents>,
): NetWorthPoint[] {
  if (accounts.length === 0) return [];
  const current = monthOf(today);
  const first = accounts.reduce(
    (min, a) => (monthOf(a.openingDate) < min ? monthOf(a.openingDate) : min),
    current,
  );
  const byMonth = new Map<ISOMonth, Cents[]>();
  const known = new Set(accounts.map((a) => a.id));
  for (const e of monthEnds) {
    if (!known.has(e.accountId) || e.month >= current) continue;
    const list = byMonth.get(e.month) ?? [];
    list.push(e.balance);
    byMonth.set(e.month, list);
  }
  const out: NetWorthPoint[] = [];
  for (let m = first; m < current; m = addMonths(m, 1))
    out.push({ month: m, ...netWorthOf(byMonth.get(m) ?? []) });
  out.push({ month: current, ...netWorthOf(accounts.map((a) => balancesNow.get(a.id) ?? 0)) });
  return out;
}

/**
 * NET-2: the change this month (against last month's end) and over 12 months (against the
 * end of the month 12 months ago, or the first point when the history is shorter).
 */
export function changes(series: readonly NetWorthPoint[]): { month: Cents; year: Cents } | null {
  const last = series.at(-1);
  if (!last) return null;
  const prev = series.at(-2);
  const yearAgo = series.length > 12 ? series[series.length - 13]! : series[0]!;
  return { month: prev ? last.netWorth - prev.netWorth : 0, year: last.netWorth - yearAgo.netWorth };
}

/** NET-2's Assets and Debts groups: debts are debt kinds with money owed or nothing yet. */
export const isAsset = (a: Pick<Account, 'kind'>, balance: Cents): boolean =>
  !isDebtKind(a.kind) || balance > 0;
