import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useRepositories } from '@/app/RepositoryProvider';
import { addDays } from '@/domain/services/dates';
import { CheckIndex, dutiesLeft } from '@/domain/services/duties';
import type { DutyCheck, ISODate, UUID, Weekday } from '@/domain/types';
import { useToday } from '@/features/settings/hooks';
import { useToast } from '@/ui/Toast';

/**
 * Duty queries (V1.6 design §4). The page, the daily view and the navigation badge share
 * these keys, so one optimistic update shows a check everywhere at once (NFR-17).
 */
export const dutyKeys = {
  all: ['duties'] as const,
  list: ['duties', 'list'] as const,
  checksAll: ['duties', 'checks'] as const,
  checks: (from: ISODate, to: ISODate) => ['duties', 'checks', from, to] as const,
};

export function useDuties() {
  const { duties } = useRepositories();
  return useQuery({ queryKey: dutyKeys.list, queryFn: () => duties.list() });
}

export function useDutyChecks(from: ISODate, to: ISODate) {
  const { duties } = useRepositories();
  return useQuery({ queryKey: dutyKeys.checks(from, to), queryFn: () => duties.checks(from, to) });
}

/**
 * The checks the Duties page needs: the dates its cards show (yesterday to five days ahead)
 * and the week before each, for "missed last week" (DUTY-8).
 */
export function usePageChecks(today: ISODate) {
  return useDutyChecks(addDays(today, -8), addDays(today, 6));
}

type Snapshot = [QueryKey, DutyCheck[] | undefined][];

function patchChecks(
  qc: ReturnType<typeof useQueryClient>,
  date: ISODate,
  patch: (list: DutyCheck[]) => DutyCheck[],
): Snapshot {
  const snapshot: Snapshot = [];
  for (const [key, data] of qc.getQueriesData<DutyCheck[]>({ queryKey: dutyKeys.checksAll })) {
    const [, , from, to] = key as readonly [string, string, string, string];
    if (!data || date < from || date > to) continue;
    snapshot.push([key, data]);
    qc.setQueryData<DutyCheck[]>(key, patch(data));
  }
  return snapshot;
}

/** Checks or unchecks a duty (DUTY-7): shown at once, saved, rolled back with a toast on failure. */
export function useSetDutyCheck() {
  const { duties } = useRepositories();
  const qc = useQueryClient();
  const toast = useToast();
  const today = useToday();
  return useMutation({
    mutationFn: ({ dutyId, date, checked }: { dutyId: UUID; date: ISODate; checked: boolean }) =>
      duties.setCheck(dutyId, date, checked, today),
    onMutate: async ({ dutyId, date, checked }) => {
      await qc.cancelQueries({ queryKey: dutyKeys.checksAll });
      const snapshot = patchChecks(qc, date, (list) => {
        const rest = list.filter((c) => !(c.dutyId === dutyId && c.date === date));
        const existing = list.find((c) => c.dutyId === dutyId && c.date === date);
        return checked ? [...rest, existing ?? { dutyId, date, checkedOn: today }] : rest;
      });
      return { snapshot };
    },
    onError: (e, _vars, ctx) => {
      ctx?.snapshot.forEach(([key, data]) => qc.setQueryData(key, data));
      toast.error(e);
    },
  });
}

/** Creating, editing, moving and deleting duty days (DUTY-1, DUTY-3, DUTY-4). */
export function useDutyDayActions() {
  const { duties } = useRepositories();
  const qc = useQueryClient();
  const today = useToday();
  const done = () => qc.invalidateQueries({ queryKey: dutyKeys.all });
  return {
    save: useMutation({
      mutationFn: ({ weekday, items }: { weekday: Weekday; items: { id?: UUID; title: string }[] }) =>
        duties.saveDay(weekday, items, today),
      onSettled: done,
    }),
    move: useMutation({
      mutationFn: ({ from, to }: { from: Weekday; to: Weekday }) => duties.moveDay(from, to, today),
      onSettled: done,
    }),
    remove: useMutation({
      mutationFn: (weekday: Weekday) => duties.deleteDay(weekday),
      onSettled: done,
    }),
  };
}

/**
 * What's left now (DUTY-11, DUTY-12): today's unchecked duties and yesterday's while it's
 * open. Shares the checks cache with the daily view and the page, so a check anywhere
 * updates the badge at once.
 */
export function useDutiesLeft() {
  const today = useToday();
  const { data: duties = [] } = useDuties();
  const { data: checks = [] } = useDutyChecks(addDays(today, -1), today);
  return dutiesLeft(duties, new CheckIndex(checks), today);
}
