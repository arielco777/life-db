import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useRepositories } from '@/app/RepositoryProvider';
import type { DateRange, HabitEntryRepository } from '@/domain/repositories';
import { validateEntryValue } from '@/domain/schemas';
import type { Habit, HabitEntry, ISODate, UUID } from '@/domain/types';
import { useToast } from '@/ui/Toast';

/**
 * Entry queries are keyed by range and optional habit filter, so the daily view, the
 * monthly grid and a habit page can each cache their own window. Writes patch every
 * cached window that contains the (habit, date) instead of refetching (NFR-1).
 */
export const entryKeys = {
  all: ['entries'] as const,
  range: (range: DateRange, habitIds?: readonly UUID[]) =>
    ['entries', range.from, range.to, habitIds ? [...habitIds].sort().join(',') : '*'] as const,
};

export function useEntries(range: DateRange, habitIds?: readonly UUID[]) {
  const { entries } = useRepositories();
  return useQuery({
    queryKey: entryKeys.range(range, habitIds),
    queryFn: () => entries.forRange(range, habitIds ? [...habitIds] : undefined),
  });
}

const covers = (key: QueryKey, habitId: UUID, date: ISODate) => {
  const [, from, to, filter] = key as readonly [string, string, string, string];
  return date >= from && date <= to && (filter === '*' || filter.split(',').includes(habitId));
};

/**
 * Entry writes share one queue (SAVE-2): each is written after the one before it, in the
 * order made, wherever it was made. `onMutate` still runs at once, so the screen doesn't wait.
 */
export const ENTRY_WRITES = { id: 'entries' } as const;

type QC = ReturnType<typeof useQueryClient>;

/** Applies `patch` to every cached entry list that covers (habit, date). */
function patchCaches(qc: QC, habitId: UUID, date: ISODate, patch: (list: HabitEntry[]) => HabitEntry[]) {
  for (const [key, data] of qc.getQueriesData<HabitEntry[]>({ queryKey: entryKeys.all })) {
    if (data && covers(key, habitId, date)) qc.setQueryData<HabitEntry[]>(key, patch(data));
  }
}

const isRecord = (habitId: UUID, date: ISODate) => (e: HabitEntry) =>
  e.habitId === habitId && e.date === date;

/** Puts `entry` in place of the record for its (habit, date), adding it when missing (SAVE-3). */
const upsert = (entry: HabitEntry) => (list: HabitEntry[]) =>
  list.some(isRecord(entry.habitId, entry.date))
    ? list.map((e) => (isRecord(entry.habitId, entry.date)(e) ? entry : e))
    : [...list, entry];

const without = (habitId: UUID, date: ISODate) => (list: HabitEntry[]) =>
  list.filter((e) => !isRecord(habitId, date)(e));

/**
 * After a failed write, shows what the database has for (habit, date) instead of a picture
 * from before the write, so writes that committed after it stay on screen (SAVE-4). Awaited
 * by `onError`, so queued writes go on only after it.
 */
async function reloadRecord(qc: QC, entries: HabitEntryRepository, habitId: UUID, date: ISODate) {
  try {
    const [saved] = await entries.forRange({ from: date, to: date }, [habitId]);
    patchCaches(qc, habitId, date, saved ? upsert(saved) : without(habitId, date));
  } catch {
    // The database can't be read either: refetch the covering lists when it can.
    await qc.invalidateQueries({
      predicate: (q) => isEntryKey(q.queryKey) && covers(q.queryKey, habitId, date),
    });
  }
}

const isEntryKey = (key: QueryKey) => key[0] === entryKeys.all[0] && key.length === 4;

export interface SetEntryVars {
  habit: Pick<Habit, 'id' | 'type' | 'ratingScale' | 'startDate'>;
  date: ISODate;
  value: number;
  /** `undefined` keeps the current note, `null` clears it (ENT-3). */
  note?: string | null;
}

/**
 * Logs a value (ENT-1, ENT-5): validated, shown immediately, then saved in order (SAVE-2).
 * On success every view shows the saved entry (SAVE-3); on failure they show the database's
 * record again and a toast explains why (SAVE-4).
 */
export function useSetEntry() {
  const { entries } = useRepositories();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    scope: ENTRY_WRITES,
    mutationFn: ({ habit, date, value, note }: SetEntryVars) => entries.set(habit.id, date, value, note),
    onMutate: async ({ habit, date, value, note }) => {
      validateEntryValue(habit, value); // throws → onError, nothing is applied
      await qc.cancelQueries({ queryKey: entryKeys.all });
      const now = new Date().toISOString();
      patchCaches(qc, habit.id, date, (list) => {
        const existing = list.find((e) => e.habitId === habit.id && e.date === date);
        const next: HabitEntry = {
          id: existing?.id ?? `optimistic:${habit.id}:${date}`,
          habitId: habit.id,
          date,
          value,
          note: note === undefined ? existing?.note : note?.trim() || undefined,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        return existing ? list.map((e) => (e === existing ? next : e)) : [...list, next];
      });
    },
    onSuccess: (saved, { habit }) => {
      patchCaches(qc, saved.habitId, saved.date, upsert(saved));
      // Logged yesterday for a habit that starts today: its start date moved there (ENT-6).
      // `['habits']` is habitKeys.all, which imports this file.
      if (saved.date < habit.startDate) void qc.invalidateQueries({ queryKey: ['habits'] });
    },
    onError: async (e, { habit, date }) => {
      toast.error(e);
      await reloadRecord(qc, entries, habit.id, date);
    },
  });
}

/** Removes the value: "not logged" (ENT-2). Shown at once, saved in order like a set. */
export function useClearEntry() {
  const { entries } = useRepositories();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    scope: ENTRY_WRITES,
    mutationFn: ({ habitId, date }: { habitId: UUID; date: ISODate }) => entries.clear(habitId, date),
    onMutate: async ({ habitId, date }) => {
      await qc.cancelQueries({ queryKey: entryKeys.all });
      patchCaches(qc, habitId, date, without(habitId, date));
    },
    // Also repairs a refetch that ran between the click and the write (SAVE-3).
    onSuccess: (_r, { habitId, date }) => patchCaches(qc, habitId, date, without(habitId, date)),
    onError: async (e, { habitId, date }) => {
      toast.error(e);
      await reloadRecord(qc, entries, habitId, date);
    },
  });
}
