import { useState } from 'react';
import { Route, Routes, useSearchParams } from 'react-router-dom';
import { AccountDialog } from './AccountDialog';
import { AccountPage } from './AccountPage';
import { useAccounts } from './hooks';
import { Overview } from './Overview';
import { TransactionDialog } from './TransactionDialog';
import { TRANSACTION_PARAMS, TransactionsTab } from './TransactionsTab';
import type { Transaction } from '@/domain/types';
import { Tabs, type TabDef } from '@/ui/Tabs';

type Tab = 'overview' | 'transactions';
const TABS: TabDef<Tab>[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'transactions', label: 'Transactions' },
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

type Dialog = { kind: 'transaction'; transaction?: Transaction } | { kind: 'account' } | null;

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
      if (next !== 'transactions') for (const k of TRANSACTION_PARAMS) out.delete(k);
      return out;
    });
  const open = (transaction: Transaction) => setDialog({ kind: 'transaction', transaction });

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
          {tab === 'overview' ? (
            <Overview
              onAddAccount={() => setDialog({ kind: 'account' })}
              onOpen={open}
              onSeeAll={() => select('transactions')}
            />
          ) : (
            <TransactionsTab onOpen={open} />
          )}
        </Tabs>
      )}
      {dialog?.kind === 'transaction' && (
        <TransactionDialog transaction={dialog.transaction} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'account' && <AccountDialog onClose={() => setDialog(null)} />}
    </section>
  );
}
