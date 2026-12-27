import { Link } from 'react-router-dom';
import { useAccounts, useBalances, useMonthEnds, useRecurringItems } from './hooks';
import { aprText } from './debtText';
import { balanceText, monthLabel, signedNet } from './labels';
import { NetWorthChart } from './NetWorthChart';
import { addMonths, monthOf } from '@/domain/services/dates';
import { formatAmount } from '@/domain/services/money';
import { changes, isAsset, netWorthByMonth, netWorthOf } from '@/domain/services/netWorth';
import { payoff, paymentSource, type Payoff } from '@/domain/services/payoff';
import { isDebtKind, type Account, type Cents, type ISOMonth } from '@/domain/types';
import { useToday } from '@/features/settings/hooks';

export type NetWorthRange = '12m' | 'all';
const RANGES: [NetWorthRange, string][] = [
  ['12m', '12 months'],
  ['all', 'All time'],
];

interface DebtRow {
  account: Account;
  owed: Cents;
  payment: Cents | null;
  estimate: Payoff | null;
}

/**
 * The Net worth tab (NET-1..3, DEBT-5, design §4.3): net worth with assets and owed, the change
 * this month and over 12 months, the month-end chart for 12 months or all time (in the URL),
 * accounts under Assets and Debts, and the debts with their payoff estimates.
 */
export function NetWorthTab({ range, onRange }: { range: NetWorthRange; onRange(r: NetWorthRange): void }) {
  const today = useToday();
  const current = monthOf(today);
  const accounts = useAccounts().data;
  const balances = useBalances().data;
  const items = useRecurringItems().data;
  const first: ISOMonth | undefined = accounts?.reduce<ISOMonth | undefined>((min, a) => {
    const m = monthOf(a.openingDate);
    return !min || m < min ? m : min;
  }, undefined);
  const lastMonth = addMonths(current, -1);
  const ends = useMonthEnds(first ?? current, lastMonth, !!first && first <= lastMonth);
  if (!accounts || !balances || !items || (first && first <= lastMonth && !ends.data)) return null;

  const balanceOf = (a: Account) => balances.get(a.id) ?? 0;
  const now = netWorthOf(accounts.map(balanceOf));
  const series = netWorthByMonth(accounts, ends.data ?? [], today, balances);
  const change = changes(series);
  const shown = range === 'all' ? series : series.slice(-13);
  const assets = accounts.filter((a) => isAsset(a, balanceOf(a)));
  const debtAccounts = accounts.filter((a) => !isAsset(a, balanceOf(a)));

  const debts: DebtRow[] = debtAccounts
    .filter((a) => balanceOf(a) < 0)
    .map((account) => {
      const owed = -balanceOf(account);
      const source = paymentSource(account, items);
      const payment = source.kind === 'none' ? null : source.cents;
      const estimate =
        account.aprBps !== undefined && payment !== null
          ? payoff(owed, account.aprBps, payment, current)
          : null;
      return { account, owed, payment, estimate };
    })
    .sort((a, b) => b.owed - a.owed || a.account.name.localeCompare(b.account.name));
  const paidMonths = debts.map((d) => (d.estimate?.kind === 'paid' ? d.estimate.month : null));
  const debtFree =
    debts.length > 0 && paidMonths.every((m) => m !== null)
      ? paidMonths.reduce((max, m) => (m! > max! ? m : max))
      : null;

  return (
    <>
      <section className="stack-sm" aria-labelledby="nw-now">
        <h2 id="nw-now" className="sr-only">
          Net worth now
        </h2>
        <p className="money-sum">
          <strong>Net worth {formatAmount(now.netWorth)}</strong> · assets {formatAmount(now.assets)} · owed{' '}
          {formatAmount(now.owed)}
        </p>
        {change && series.length > 1 && (
          <p className="small">
            {signedNet(change.month)} this month · {signedNet(change.year)} in 12 months
          </p>
        )}
      </section>
      <section className="stack-sm" aria-labelledby="nw-chart">
        <div className="section-head">
          <h2 id="nw-chart">By month</h2>
          <div className="segmented" role="radiogroup" aria-label="Range">
            {RANGES.map(([r, label]) => (
              <label key={r} className={range === r ? 'on' : undefined}>
                <input type="radio" name="nw-range" checked={range === r} onChange={() => onRange(r)} />
                {label}
              </label>
            ))}
          </div>
        </div>
        <NetWorthChart series={shown} title="Net worth at the end of each month" />
      </section>
      <div className="nw-groups">
        <AccountGroup title="Assets" accounts={assets} balanceOf={balanceOf} />
        <AccountGroup title="Debts" accounts={debtAccounts} balanceOf={balanceOf} />
      </div>
      {debts.length > 0 && (
        <section className="stack-sm" aria-labelledby="nw-debts">
          <h2 id="nw-debts">Paying off</h2>
          <div className="table-scroll">
            <table className="stats-table money-debts">
              <thead>
                <tr>
                  <th scope="col">Debt</th>
                  <th scope="col" className="num">
                    Owed
                  </th>
                  <th scope="col" className="num">
                    APR
                  </th>
                  <th scope="col" className="num">
                    Payment
                  </th>
                  <th scope="col">Paid off</th>
                </tr>
              </thead>
              <tbody>
                {debts.map((d) => (
                  <tr key={d.account.id}>
                    <td>
                      <Link to={`/money/accounts/${d.account.id}`}>{d.account.name}</Link>
                    </td>
                    <td className="num">{formatAmount(d.owed)}</td>
                    <td className="num">
                      {d.account.aprBps !== undefined ? aprText(d.account.aprBps) : '—'}
                    </td>
                    <td className="num">{d.payment !== null ? formatAmount(d.payment) : '—'}</td>
                    <td>{estimateCell(d)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Total owed</th>
                  <td className="num">{formatAmount(debts.reduce((s, d) => s + d.owed, 0))}</td>
                  <td colSpan={3} />
                </tr>
              </tfoot>
            </table>
          </div>
          {debtFree && (
            <p>
              <strong>Debt-free by {monthLabel(debtFree)}</strong>
            </p>
          )}
        </section>
      )}
    </>
  );
}

/** "Mar 2031", or what's missing for an estimate, linking to the account (DEBT-5). */
function estimateCell(d: DebtRow) {
  const link = (text: string) => <Link to={`/money/accounts/${d.account.id}`}>{text} →</Link>;
  if (d.account.aprBps === undefined)
    return link(d.payment === null ? 'add the APR and a payment' : 'add the APR');
  if (d.payment === null) return link('add a payment');
  switch (d.estimate!.kind) {
    case 'paid':
      return SHORT_MONTH.format(new Date(`${d.estimate!.month}-01T00:00:00Z`));
    case 'never':
      return 'never at this payment';
    case 'too_long':
      return 'more than 50 years';
  }
}

const SHORT_MONTH = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });

function AccountGroup({
  title,
  accounts,
  balanceOf,
}: {
  title: string;
  accounts: Account[];
  balanceOf(a: Account): Cents;
}) {
  if (accounts.length === 0) return null;
  return (
    <section className="stack-sm" aria-label={title}>
      <h2>{title}</h2>
      <ul className="plain list">
        {accounts.map((a) => (
          <li key={a.id} className="list-row">
            <Link className="grow" to={`/money/accounts/${a.id}`}>
              {a.name}
            </Link>
            {a.archivedAt && <span className="small muted">archived</span>}
            <span className="num">
              {isDebtKind(a.kind) ? balanceText(a.kind, balanceOf(a)) : formatAmount(balanceOf(a))}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
