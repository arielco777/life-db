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

/** Duty check writes share one queue (SAVE-2), like habit entries. */
export const DUTY_CHECK_WRITES = { id: 'duty-checks' } as const;

type QC = ReturnType<typeof useQueryClient>;

/** Applies `patch` to every cached checks list that covers `date`. */
function patchChecks(qc: QC, date: ISODate, patch: (list: DutyCheck[]) => DutyCheck[]) {
  for (const [key, data] of qc.getQueriesData<DutyCheck[]>({ queryKey: dutyKeys.checksAll })) {
    if (data && covers(key, date)) qc.setQueryData<DutyCheck[]>(key, patch(data));
  }
}

const covers = (key: QueryKey, date: ISODate) => {
  const [, , from, to] = key as readonly [string, string, string, string];
  return date >= from && date <= to;
};

/** Makes (duty, date) checked with `check`, or unchecked when it's null. Keeps an existing check. */
const setTo = (dutyId: UUID, date: ISODate, check: DutyCheck | null) => (list: DutyCheck[]) => {
  const same = (c: DutyCheck) => c.dutyId === dutyId && c.date === date;
  const existing = list.find(same);
  if (!check) return existing ? list.filter((c) => !same(c)) : list;
  return existing ? list : [...list, check];
};

/**
 * Checks or unchecks a duty (DUTY-7): shown at once and saved in order (SAVE-2). On success
 * every view shows what was written (SAVE-3); on failure they show the database again, with a
 * toast (SAVE-4).
 */
export function useSetDutyCheck() {
  const { duties } = useRepositories();
  const qc = useQueryClient();
  const toast = useToast();
  const today = useToday();
  return useMutation({
    scope: DUTY_CHECK_WRITES,
    mutationFn: ({ dutyId, date, checked }: { dutyId: UUID; date: ISODate; checked: boolean }) =>
      duties.setCheck(dutyId, date, checked, today),
    onMutate: async ({ dutyId, date, checked }) => {
      await qc.cancelQueries({ queryKey: dutyKeys.checksAll });
      patchChecks(qc, date, setTo(dutyId, date, checked ? { dutyId, date, checkedOn: today } : null));
    },
    onSuccess: (_r, { dutyId, date, checked }) =>
      patchChecks(qc, date, setTo(dutyId, date, checked ? { dutyId, date, checkedOn: today } : null)),
    onError: async (e, { dutyId, date }) => {
      toast.error(e);
      try {
        const saved = (await duties.checks(date, date)).find((c) => c.dutyId === dutyId) ?? null;
        // An existing check on screen may carry another checkedOn: replace it with the saved one.
        patchChecks(qc, date, (list) => setTo(dutyId, date, saved)(setTo(dutyId, date, null)(list)));
      } catch {
        await qc.invalidateQueries({
          predicate: (q) =>
            q.queryKey[0] === dutyKeys.checksAll[0] &&
            q.queryKey[1] === dutyKeys.checksAll[1] &&
            covers(q.queryKey, date),
        });
      }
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
