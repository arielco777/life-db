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
import { budgetsIn, firstMonth, type BudgetInMonth } from '@/domain/services/budgets';
import { monthOf } from '@/domain/services/dates';
import { dueList } from '@/domain/services/recurring';
import type { Repositories } from '@/domain/repositories';
import type { ISODate, ISOMonth, UUID } from '@/domain/types';
import { goalKeys } from '@/features/goals/hooks';
import { useToday } from '@/features/settings/hooks';
import { useToast } from '@/ui/Toast';
import { overBudgetText } from './budgetText';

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
  budgets: ['money', 'budgets'] as const,
  spent: (from: ISOMonth, to: ISOMonth) => ['money', 'spent', from, to] as const,
  monthEnds: (from: ISOMonth, to: ISOMonth) => ['money', 'monthEnds', from, to] as const,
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

/** Each account's balance at the end of each month in the range (NET-3). */
export function useMonthEnds(from: ISOMonth, to: ISOMonth, enabled = true) {
  const { accounts } = useRepositories();
  return useQuery({
    queryKey: moneyKeys.monthEnds(from, to),
    queryFn: () => accounts.monthEnds(from, to),
    enabled,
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
    onSettled: () => {
      // Savings goals count account balances (SAV-1), so they reload too, once Money's own
      // queries have; the write waits only for those.
      const money = qc.invalidateQueries({ queryKey: moneyKeys.all });
      void money.then(() => qc.invalidateQueries({ queryKey: goalKeys.all }));
      return money;
    },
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
  const repos = useRepositories();
  const { transactions } = repos;
  const watch = useBudgetWatch();
  const monthOfTx = async (id: UUID) => {
    const t = await transactions.get(id);
    return t ? [monthOf(t.date)] : [];
  };
  return {
    create: useMoneyMutation((input: NewTransaction) =>
      watch([monthOf(input.date)], () => transactions.create(input)),
    ),
    update: useMoneyMutation(async ({ id, patch }: { id: UUID; patch: TransactionPatch }) => {
      const months = await monthOfTx(id);
      if (patch.date) months.push(monthOf(patch.date));
      return watch(months, () => transactions.update(id, patch));
    }),
    remove: useMoneyMutation(async (id: UUID) => watch(await monthOfTx(id), () => transactions.remove(id))),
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
  const watch = useBudgetWatch();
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
        watch([monthOf(input.date)], () => recurringItems.record(id, occurrence, input)),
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

// ───────── Budgets (V1.3.1, design §4) ─────────

/** Every live budget and its month rows (a small table). */
export function useBudgets() {
  const { budgets } = useRepositories();
  return useQuery({
    queryKey: moneyKeys.budgets,
    queryFn: async () => {
      const [list, rows] = await Promise.all([budgets.list(), budgets.months()]);
      return { budgets: list, rows };
    },
  });
}

/** BUD-5: other spending per category and month, in one query. */
export function useSpent(from: ISOMonth, to: ISOMonth, enabled = true) {
  const { budgets } = useRepositories();
  return useQuery({
    queryKey: moneyKeys.spent(from, to),
    queryFn: () => budgets.spent(from, to),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/**
 * The budgets that apply in `month`, with their states (BUD-6, BUD-7), and that month's other
 * spending by category. Spending loads from the first budget month, for carry-over.
 */
export function useBudgetMonth(month: ISOMonth) {
  const budgets = useBudgets();
  const first = firstMonth(budgets.data?.rows ?? []);
  const from = first !== null && first < month ? first : month;
  const spent = useSpent(from, month, !!budgets.data);
  const loaded = !!budgets.data && !!spent.data;
  const list: BudgetInMonth[] = loaded
    ? budgetsIn(budgets.data!.budgets, budgets.data!.rows, spent.data!, month)
    : [];
  const spentThisMonth = (spent.data ?? []).filter((s) => s.month === month);
  return { loaded, first, budgets: list, all: budgets.data, spent: spentThisMonth };
}

export function useBudgetActions() {
  const { budgets } = useRepositories();
  return {
    set: useMoneyMutation(
      (b: { categoryId: UUID | null; fromMonth: ISOMonth; amountCents: number; carryOver: boolean }) =>
        budgets.set(b.categoryId, b.fromMonth, b.amountCents, b.carryOver),
    ),
    remove: useMoneyMutation((b: { categoryId: UUID | null; fromMonth: ISOMonth }) =>
      budgets.remove(b.categoryId, b.fromMonth),
    ),
  };
}

/** The budgets over in each of `months`, read straight from the database. */
async function overIn(repos: Repositories, months: ISOMonth[]): Promise<Map<ISOMonth, BudgetInMonth[]>> {
  const out = new Map<ISOMonth, BudgetInMonth[]>();
  const [list, rows] = await Promise.all([repos.budgets.list(), repos.budgets.months()]);
  if (list.length === 0 || months.length === 0) return out;
  const last = months.reduce((a, b) => (a > b ? a : b));
  const first = firstMonth(rows) ?? last;
  const spent = await repos.budgets.spent(first < last ? first : last, last);
  for (const m of months)
    out.set(
      m,
      budgetsIn(list, rows, spent, m).filter((b) => b.status === 'over'),
    );
  return out;
}

/**
 * BUD-11: runs a transaction write and then shows one toast naming every budget it pushed
 * over, in the months it touched. Budgets already over before the write aren't named.
 */
export function useBudgetWatch() {
  const repos = useRepositories();
  const toast = useToast();
  const categories = useMoneyCategories().data;
  return async <R>(months: ISOMonth[], write: () => Promise<R>): Promise<R> => {
    const unique = [...new Set(months)];
    // The check never fails the write: without it, there's just no toast.
    const before = await overIn(repos, unique).catch(() => null);
    const result = await write();
    const after = before && (await overIn(repos, unique).catch(() => null));
    if (!before || !after) return result;
    const names = new Map((categories ?? []).map((c) => [c.id, c.name]));
    const went = unique.flatMap((m) => {
      const was = new Set((before.get(m) ?? []).map((b) => b.budget.id));
      return (after.get(m) ?? []).filter((b) => !was.has(b.budget.id)).map((b) => ({ month: m, b }));
    });
    if (went.length > 0)
      toast.show(
        overBudgetText(
          went.map(({ month, b }) => ({
            name: b.budget.categoryId === null ? null : (names.get(b.budget.categoryId) ?? 'A category'),
            month,
            overBy: -b.state.left,
          })),
        ),
      );
    return result;
  };
}

/** BUD-12, NAV-7: recurring items due and budgets over this month, for the badges. */
export function useMoneyBadge(): { due: number; over: number } {
  const today = useToday();
  const due = useMoneyDue();
  const { budgets } = useBudgetMonth(monthOf(today));
  return { due, over: budgets.filter((b) => b.status === 'over').length };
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
