import { useState } from 'react';
import { Route, Routes, useSearchParams } from 'react-router-dom';
import { AccountDialog } from './AccountDialog';
import { AccountPage } from './AccountPage';
import { BudgetsTab } from './BudgetsTab';
import { useAccounts } from './hooks';
import { MonthsTab } from './MonthsTab';
import { NetWorthTab } from './NetWorthTab';
import { Overview } from './Overview';
import { RecurringDialog } from './RecurringDialog';
import { RecurringTab } from './RecurringTab';
import { TransactionDialog } from './TransactionDialog';
import { TRANSACTION_PARAMS, TransactionsTab } from './TransactionsTab';
import type { ISODate, RecurringItem, Transaction } from '@/domain/types';
import { Tabs, type TabDef } from '@/ui/Tabs';

type Tab = 'overview' | 'transactions' | 'recurring' | 'budgets' | 'networth' | 'months';
const TABS: TabDef<Tab>[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'transactions', label: 'Transactions' },
  { key: 'recurring', label: 'Recurring' },
  { key: 'budgets', label: 'Budgets' },
  { key: 'networth', label: 'Net worth' },
  { key: 'months', label: 'Months' },
];

/** `/money` and `/money/accounts/:id` (MNY-1, MNY-5). */
export function MoneyRoutes() {
  return (
    <Routes>
      <Route index element={<MoneyPage />} />
      <Route path="accounts/:id" element={<AccountPage />} />
    </Routes>
  );
}

type Dialog =
  | { kind: 'transaction'; transaction?: Transaction }
  | { kind: 'record'; item: RecurringItem; due: ISODate }
  | { kind: 'recurring'; item?: RecurringItem }
  | { kind: 'account' }
  | null;

/**
 * The Money page (MNY-1): tabs kept in the URL (`?tab=`), *Add transaction* on every tab,
 * and the empty state while there are no accounts.
 */
export function MoneyPage() {
  const [params, setParams] = useSearchParams();
  const accounts = useAccounts();
  const [dialog, setDialog] = useState<Dialog>(null);
  const tab: Tab = TABS.find((t) => t.key === params.get('tab'))?.key ?? 'overview';
  const empty = accounts.data?.length === 0;

  const select = (next: Tab) =>
    setParams((p) => {
      const out = new URLSearchParams(p);
      if (next === 'overview') out.delete('tab');
      else out.set('tab', next);
      // Each tab's own params (filters, the selected month) go when the tab changes.
      if (next !== tab) for (const k of [...TRANSACTION_PARAMS, 'range']) out.delete(k);
      return out;
    });
  const open = (transaction: Transaction) => setDialog({ kind: 'transaction', transaction });
  /** The Months and Budgets tabs keep their month in the URL. */
  const selectMonth = (m: string) =>
    setParams(
      (p) => {
        const out = new URLSearchParams(p);
        out.set('month', m);
        return out;
      },
      { replace: true },
    );

  return (
    <section className="stack">
      <div className="page-header">
        <h1 className="page-title">Money</h1>
        {accounts.data && !empty && (
          <button type="button" onClick={() => setDialog({ kind: 'transaction' })}>
            + Add transaction
          </button>
        )}
      </div>
      {empty && (
        <div className="card empty">
          <p>Add an account to start tracking money: cash, a bank account or a credit card.</p>
          <button type="button" onClick={() => setDialog({ kind: 'account' })}>
            Add account
          </button>
        </div>
      )}
      {accounts.data && !empty && (
        <Tabs label="Money" tabs={TABS} selected={tab} onSelect={select}>
          {tab === 'overview' && (
            <Overview
              onAddAccount={() => setDialog({ kind: 'account' })}
              onOpen={open}
              onRecord={(item, due) => setDialog({ kind: 'record', item, due })}
              onSeeAll={() => select('transactions')}
              onSeeBudgets={() => select('budgets')}
            />
          )}
          {tab === 'transactions' && <TransactionsTab onOpen={open} />}
          {tab === 'months' && (
            <MonthsTab selected={params.get('month') ?? undefined} onSelect={selectMonth} />
          )}
          {tab === 'budgets' && (
            <BudgetsTab selected={params.get('month') ?? undefined} onSelect={selectMonth} />
          )}
          {tab === 'networth' && (
            <NetWorthTab
              range={params.get('range') === 'all' ? 'all' : '12m'}
              onRange={(r) =>
                setParams(
                  (p) => {
                    const out = new URLSearchParams(p);
                    if (r === 'all') out.set('range', 'all');
                    else out.delete('range');
                    return out;
                  },
                  { replace: true },
                )
              }
            />
          )}
          {tab === 'recurring' && (
            <RecurringTab
              onAdd={() => setDialog({ kind: 'recurring' })}
              onOpen={(item) => setDialog({ kind: 'recurring', item })}
            />
          )}
        </Tabs>
      )}
      {dialog?.kind === 'transaction' && (
        <TransactionDialog transaction={dialog.transaction} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'record' && (
        <TransactionDialog record={{ item: dialog.item, due: dialog.due }} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'recurring' && <RecurringDialog item={dialog.item} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'account' && <AccountDialog onClose={() => setDialog(null)} />}
    </section>
  );
}
