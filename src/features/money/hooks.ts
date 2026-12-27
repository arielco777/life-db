import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRepositories } from '@/app/RepositoryProvider';
import type {
  AccountPatch,
  NewAccount,
  NewTransaction,
  TransactionFilters,
  TransactionPatch,
} from '@/domain/repositories';
import type { ISOMonth, UUID } from '@/domain/types';
import { useToast } from '@/ui/Toast';

/**
 * Money queries (V1.3.0 design §4). Every key starts with `money`, so one invalidation after a
 * write refreshes balances, totals and lists everywhere (MNY-8).
 */
export const moneyKeys = {
  all: ['money'] as const,
  accounts: ['money', 'accounts'] as const,
  balances: ['money', 'balances'] as const,
  categories: ['money', 'categories'] as const,
  recurring: ['money', 'recurring'] as const,
  transactions: (filters: TransactionFilters, limit: number) =>
    ['money', 'transactions', filters, limit] as const,
  account: (id: UUID, limit: number) => ['money', 'account', id, limit] as const,
  monthTotals: (from: ISOMonth, to: ISOMonth) => ['money', 'monthTotals', from, to] as const,
};

/** Rows per page of a transactions list (MNY-9). */
export const PAGE = 100;

/** Every account, archived ones included (lists and filters need their names). */
export function useAccounts() {
  const { accounts } = useRepositories();
  return useQuery({ queryKey: moneyKeys.accounts, queryFn: () => accounts.list({ includeArchived: true }) });
}

export function useBalances() {
  const { accounts } = useRepositories();
  return useQuery({ queryKey: moneyKeys.balances, queryFn: () => accounts.balances() });
}

/** Every spending category, archived ones included. */
export function useMoneyCategories() {
  const { moneyCategories } = useRepositories();
  return useQuery({
    queryKey: moneyKeys.categories,
    queryFn: () => moneyCategories.list({ includeArchived: true }),
  });
}

/** Every recurring item, stopped and deleted ones included (for old links' names). */
export function useRecurringItems() {
  const { recurringItems } = useRepositories();
  return useQuery({
    queryKey: moneyKeys.recurring,
    queryFn: () => recurringItems.list({ includeStopped: true, includeDeleted: true }),
  });
}

/** The first `limit` transactions matching `filters`, newest first; the previous page stays while more load. */
export function useTransactions(filters: TransactionFilters, limit: number) {
  const { transactions } = useRepositories();
  return useQuery({
    queryKey: moneyKeys.transactions(filters, limit),
    queryFn: () => transactions.list(filters, { limit, offset: 0 }),
    placeholderData: keepPreviousData,
  });
}

export function useAccountTransactions(id: UUID, limit: number) {
  const { transactions } = useRepositories();
  return useQuery({
    queryKey: moneyKeys.account(id, limit),
    queryFn: () => transactions.forAccount(id, { limit, offset: 0 }),
    placeholderData: keepPreviousData,
  });
}

export function useMonthTotals(from: ISOMonth, to: ISOMonth) {
  const { transactions } = useRepositories();
  return useQuery({
    queryKey: moneyKeys.monthTotals(from, to),
    queryFn: () => transactions.monthTotals(from, to),
  });
}

/**
 * Money writes share one queue, so writes apply in the order they were made (SAVE-2); after
 * each, every Money query reloads what the database saved (SAVE-3). A failure shows a toast
 * and the saved state (SAVE-4) and rejects, so a dialog can stay open.
 */
export const MONEY_WRITES = { id: 'money' } as const;

function useMoneyMutation<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    scope: MONEY_WRITES,
    mutationFn: fn,
    onError: (e) => toast.error(e),
    onSettled: () => qc.invalidateQueries({ queryKey: moneyKeys.all }),
  });
}

export function useAccountActions() {
  const { accounts } = useRepositories();
  return {
    create: useMoneyMutation((input: NewAccount) => accounts.create(input)),
    update: useMoneyMutation(({ id, patch }: { id: UUID; patch: AccountPatch }) =>
      accounts.update(id, patch),
    ),
    reorder: useMoneyMutation((ids: UUID[]) => accounts.reorder(ids)),
    archive: useMoneyMutation((id: UUID) => accounts.archive(id)),
    restore: useMoneyMutation((id: UUID) => accounts.restore(id)),
    remove: useMoneyMutation((id: UUID) => accounts.remove(id)),
  };
}

/** How many transactions and recurring items use an account (MNY-5: Delete is only for none). */
export function useAccountUsage(id: UUID) {
  const { accounts } = useRepositories();
  return useQuery({ queryKey: ['money', 'usage', id], queryFn: () => accounts.usage(id) });
}

export function useTransactionActions() {
  const { transactions } = useRepositories();
  return {
    create: useMoneyMutation((input: NewTransaction) => transactions.create(input)),
    update: useMoneyMutation(({ id, patch }: { id: UUID; patch: TransactionPatch }) =>
      transactions.update(id, patch),
    ),
    remove: useMoneyMutation((id: UUID) => transactions.remove(id)),
  };
}

/** The oldest transaction's date, for the month filter's choices. */
export function useFirstTransactionDate() {
  const { transactions } = useRepositories();
  return useQuery({ queryKey: ['money', 'firstDate'], queryFn: () => transactions.firstDate() });
}
