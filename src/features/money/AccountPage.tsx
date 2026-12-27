import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AccountDialog } from './AccountDialog';
import {
  PAGE,
  useAccountActions,
  useAccountTransactions,
  useAccountUsage,
  useAccounts,
  useBalances,
} from './hooks';
import { aprText } from './debtText';
import { balanceText, KIND_LABELS } from './labels';
import { PayoffSection } from './PayoffSection';
import { TransactionDialog } from './TransactionDialog';
import { TransactionRows } from './TransactionRows';
import { formatAmount } from '@/domain/services/money';
import { isDebtKind, type Transaction, type UUID } from '@/domain/types';
import { useFormatDate } from '@/features/settings/hooks';
import { BackLink } from '@/ui/BackLink';
import { ConfirmDialog } from '@/ui/ConfirmDialog';

const IN_USE = 'Accounts in use by transactions, recurring items or goals can be archived instead.';

/**
 * `/money/accounts/:id` (MNY-5, design §4.7): the balance, details with Edit, Archive or
 * Restore, Delete only when nothing uses the account, a debt's Payoff (DEBT-3), then its
 * transactions with the running balance, 100 at a time.
 */
export function AccountPage() {
  const { id = '' } = useParams<{ id: UUID }>();
  const navigate = useNavigate();
  const fmt = useFormatDate();
  const accounts = useAccounts();
  const account = accounts.data?.find((a) => a.id === id);
  const balance = useBalances().data?.get(id);
  const usage = useAccountUsage(id).data;
  const actions = useAccountActions();
  const [limit, setLimit] = useState(PAGE);
  const { data } = useAccountTransactions(id, limit);
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState<Transaction | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (accounts.isPending) return null;
  if (!account)
    return (
      <section className="stack">
        <BackLink to="/money">Money</BackLink>
        <h1 className="page-title">Account not found</h1>
        <p className="muted">It may have been deleted.</p>
      </section>
    );

  const inUse = usage === undefined || usage > 0;
  const rows = data?.rows ?? [];
  return (
    <section className="stack">
      <BackLink to="/money">Money</BackLink>
      <div className="page-header">
        <h1 className="page-title">{account.name}</h1>
      </div>
      <dl className="money-account">
        <div>
          <dt>Kind</dt>
          <dd>
            {KIND_LABELS[account.kind]}
            {account.archivedAt ? ' · archived' : ''}
          </dd>
        </div>
        <div>
          <dt>Balance</dt>
          <dd>{balanceText(account.kind, balance ?? account.openingBalanceCents)}</dd>
        </div>
        <div>
          <dt>{isDebtKind(account.kind) ? 'Owed at the start' : 'Starting balance'}</dt>
          <dd>
            {balanceText(account.kind, account.openingBalanceCents)} on {fmt(account.openingDate)}
          </dd>
        </div>
        {account.aprBps !== undefined && (
          <div>
            <dt>APR</dt>
            <dd>{aprText(account.aprBps)}</dd>
          </div>
        )}
        {account.monthlyPaymentCents !== undefined && (
          <div>
            <dt>Monthly payment</dt>
            <dd>{formatAmount(account.monthlyPaymentCents)}</dd>
          </div>
        )}
        {account.note && (
          <div>
            <dt>Note</dt>
            <dd>{account.note}</dd>
          </div>
        )}
      </dl>
      <div className="row">
        <button type="button" className="secondary" onClick={() => setEditing(true)}>
          Edit
        </button>
        {account.archivedAt ? (
          <button type="button" className="secondary" onClick={() => actions.restore.mutate(account.id)}>
            Restore
          </button>
        ) : (
          <button type="button" className="secondary" onClick={() => actions.archive.mutate(account.id)}>
            Archive
          </button>
        )}
        <button
          type="button"
          className="danger"
          disabled={inUse}
          aria-describedby={inUse ? 'account-in-use' : undefined}
          onClick={() => setConfirmDelete(true)}
        >
          Delete
        </button>
      </div>
      {inUse && usage !== undefined && (
        <p id="account-in-use" className="small muted">
          {IN_USE}
        </p>
      )}
      {isDebtKind(account.kind) && balance !== undefined && (
        <PayoffSection account={account} balance={balance} onEdit={() => setEditing(true)} />
      )}
      <section className="stack-sm" aria-labelledby="account-tx">
        <h2 id="account-tx">Transactions</h2>
        {data && rows.length === 0 && <p className="muted">No transactions yet.</p>}
        {rows.length > 0 && (
          <TransactionRows rows={rows} label={`${account.name} transactions`} balance onOpen={setOpen} />
        )}
        {data && data.total > rows.length && (
          <div className="row show-more">
            <button type="button" className="secondary" onClick={() => setLimit((n) => n + PAGE)}>
              Show more
            </button>
            <span className="small muted">
              Showing {rows.length.toLocaleString()} of {data.total.toLocaleString()}
            </span>
          </div>
        )}
      </section>
      {editing && <AccountDialog account={account} onClose={() => setEditing(false)} />}
      {open && <TransactionDialog transaction={open} onClose={() => setOpen(null)} />}
      {confirmDelete && (
        <ConfirmDialog
          title="Delete this account?"
          confirmLabel="Delete"
          danger
          busy={actions.remove.isPending}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() =>
            void actions.remove.mutateAsync(account.id).then(
              () => navigate('/money'),
              () => setConfirmDelete(false),
            )
          }
        >
          <p>This can’t be undone.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
