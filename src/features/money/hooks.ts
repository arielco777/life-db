import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRepositories } from '@/app/RepositoryProvider';
import type {
  AccountPatch,
  NewAccount,
  NewMoneyCategory,
  NewRecurringItem,
  NewTransaction,
  RecurringItemPatch,
  TransactionFilters,
  TransactionPatch,
} from '@/domain/repositories';
import { StaleOccurrenceError } from '@/domain/errors';
import { dueList } from '@/domain/services/recurring';
import type { ISODate, ISOMonth, UUID } from '@/domain/types';
import { useToday } from '@/features/settings/hooks';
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

function useMoneyMutation<V, R>(fn: (v: V) => Promise<R>, quiet?: (e: unknown) => boolean) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    scope: MONEY_WRITES,
    mutationFn: fn,
    // `quiet` errors are told by the caller, in its own words.
    onError: (e) => {
      if (!quiet?.(e)) toast.error(e);
    },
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

const stale = (e: unknown) => e instanceof StaleOccurrenceError;

/**
 * Recurring item writes (MNY-15..17). `record` and `skip` leave a StaleOccurrenceError to the
 * caller, which says which occurrence was already handled.
 */
export function useRecurringActions() {
  const { recurringItems } = useRepositories();
  const today = useToday();
  return {
    create: useMoneyMutation((input: NewRecurringItem) => recurringItems.create(input)),
    update: useMoneyMutation(({ id, patch }: { id: UUID; patch: RecurringItemPatch }) =>
      recurringItems.update(id, patch),
    ),
    reorder: useMoneyMutation((ids: UUID[]) => recurringItems.reorder(ids)),
    stop: useMoneyMutation((id: UUID) => recurringItems.stop(id)),
    resume: useMoneyMutation((id: UUID) => recurringItems.resume(id, today)),
    remove: useMoneyMutation((id: UUID) => recurringItems.remove(id)),
    record: useMoneyMutation(
      ({ id, occurrence, input }: { id: UUID; occurrence: ISODate; input: NewTransaction }) =>
        recurringItems.record(id, occurrence, input),
      stale,
    ),
    skip: useMoneyMutation(
      ({ id, occurrence }: { id: UUID; occurrence: ISODate }) => recurringItems.skip(id, occurrence),
      stale,
    ),
  };
}

/** Transactions linked to a recurring item (MNY-16's delete question). */
export function useRecurringUsage(id: UUID) {
  const { recurringItems } = useRepositories();
  return useQuery({ queryKey: ['money', 'recurringUsage', id], queryFn: () => recurringItems.usage(id) });
}

/** MNY-17: what's due today or earlier, and in the next 7 days. */
export function useDueList() {
  const today = useToday();
  const items = useRecurringItems().data ?? [];
  return dueList(items, today);
}

/** MNY-17, NAV-7: how many recurring items are due today or earlier, for the badges. */
export function useMoneyDue(): number {
  return useDueList().overdue.length;
}

/** MNY-12: one month's totals per kind and category. */
export function useCategoryTotals(month: ISOMonth) {
  const { transactions } = useRepositories();
  return useQuery({
    queryKey: ['money', 'categoryTotals', month],
    queryFn: () => transactions.categoryTotals(month),
  });
}

/** MNY-12: one month's recurring expenses per item, largest first. */
export function useRecurringTotals(month: ISOMonth) {
  const { transactions } = useRepositories();
  return useQuery({
    queryKey: ['money', 'recurringTotals', month],
    queryFn: () => transactions.recurringTotals(month),
  });
}

/** Spending categories (MNY-10). */
export function useMoneyCategoryActions() {
  const { moneyCategories } = useRepositories();
  return {
    create: useMoneyMutation((input: NewMoneyCategory) => moneyCategories.create(input)),
    rename: useMoneyMutation(({ id, name }: { id: UUID; name: string }) => moneyCategories.rename(id, name)),
    reorder: useMoneyMutation((ids: UUID[]) => moneyCategories.reorder(ids)),
    archive: useMoneyMutation((id: UUID) => moneyCategories.archive(id)),
    restore: useMoneyMutation((id: UUID) => moneyCategories.restore(id)),
    remove: useMoneyMutation((id: UUID) => moneyCategories.remove(id)),
  };
}

/** Transactions using a spending category (MNY-10's delete question). */
export function useMoneyCategoryUsage(id: UUID | null) {
  const { moneyCategories } = useRepositories();
  return useQuery({
    queryKey: ['money', 'categoryUsage', id],
    queryFn: () => moneyCategories.usage(id!),
    enabled: id !== null,
  });
}
