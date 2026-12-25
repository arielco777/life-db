// @vitest-environment jsdom
/**
 * V1.2.5 SAVE-5: the state machine audit's proofs P1–P4 and P7 (docs/audits/2026-12-25-state-machines.md),
 * asserting the fixed behaviour. Real repositories and hooks over an in-memory database, with
 * chosen calls held and released in another order, as the Rust connection lock allows.
 */
import { QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { fakeClock, gatedDriver } from './helpers';
import { createNodeDriver } from './nodeDriver';
import { createQueryClient } from '@/app/queryClient';
import { RepositoryProvider } from '@/app/RepositoryProvider';
import { logicalToday } from '@/domain/services/clock';
import type { Weekday } from '@/domain/types';
import { createRepositories, migrate } from '@/data/sqlite';
import { useDutyChecks, useSetDutyCheck } from '@/features/duties/hooks';
import { useClearEntry, useEntries, useSetEntry } from '@/features/habits/entryHooks';
import { ToastProvider } from '@/ui/Toast';

const DATE = '2026-08-14';
const WEEKDAYS: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const range = { from: '2026-08-01', to: '2026-08-31' };
const day = { from: DATE, to: DATE };

async function world() {
  const inner = createNodeDriver();
  const clock = fakeClock(`${DATE}T12:00:00`);
  await migrate(inner, { clock });
  const g = gatedDriver(inner);
  const repos = createRepositories(g.driver, clock);
  /** Reads the database directly, never held. */
  const truth = createRepositories(inner, clock);
  const qc = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <RepositoryProvider repos={repos}>
      <QueryClientProvider client={qc}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    </RepositoryProvider>
  );
  /** Waits until no write is pending or queued. */
  const settled = () => waitFor(() => expect(qc.isMutating()).toBe(0));
  return { g, repos, truth, qc, wrapper, settled };
}

/**
 * Gives a later write time to reach the database. Before V1.2.5 it then commits ahead of the
 * held one; with SAVE-2 it waits in the queue instead.
 */
const letLaterWritesRun = () => act(() => new Promise((r) => setTimeout(r, 20)));

const values = (list: { date: string; value: number }[] | undefined) =>
  (list ?? []).filter((e) => e.date === DATE).map((e) => e.value);

describe('habit entry writes apply in order, and the screen matches the database (SAVE-2..4)', () => {
  it('P1 set(1), then clear: both end not logged', async () => {
    const { g, repos, truth, wrapper, settled } = await world();
    const habit = await repos.habits.create({ name: 'Run', type: 'boolean', startDate: '2026-08-01' });
    const { result } = renderHook(
      () => ({ q: useEntries(range), set: useSetEntry(), clear: useClearEntry() }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.q.data).toBeDefined());

    // The set's first call (the habit lookup) is held, so the clear could reach the database first.
    const lookup = g.hold((kind, sql) => kind === 'query' && /FROM habits/.test(sql));
    act(() => result.current.set.mutate({ habit, date: DATE, value: 1 }));
    await lookup.reached;
    act(() => result.current.clear.mutate({ habitId: habit.id, date: DATE }));
    await letLaterWritesRun();
    lookup.release();
    await settled();

    expect(values(await truth.entries.forRange(day))).toEqual([]);
    expect(values(result.current.q.data)).toEqual([]);
  });

  it('P2 set(5), then set(6): both end 6', async () => {
    const { g, repos, truth, wrapper, settled } = await world();
    const habit = await repos.habits.create({ name: 'Pages', type: 'number', startDate: '2026-08-01' });
    const { result } = renderHook(() => ({ q: useEntries(range), set: useSetEntry() }), { wrapper });
    await waitFor(() => expect(result.current.q.data).toBeDefined());

    const first = g.hold((kind, sql) => kind === 'execute' && /INSERT INTO habit_entries/.test(sql));
    act(() => result.current.set.mutate({ habit, date: DATE, value: 5 }));
    await first.reached;
    act(() => result.current.set.mutate({ habit, date: DATE, value: 6 }));
    await letLaterWritesRun();
    first.release();
    await settled();

    expect(values(await truth.entries.forRange(day))).toEqual([6]);
    expect(values(result.current.q.data)).toEqual([6]);
  });

  it('P3 A = set(5) fails after B = set(6) was made: both end 6', async () => {
    const { g, repos, truth, wrapper, settled } = await world();
    const habit = await repos.habits.create({ name: 'Pages', type: 'number', startDate: '2026-08-01' });
    const { result } = renderHook(() => ({ q: useEntries(range), a: useSetEntry(), b: useSetEntry() }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.q.data).toBeDefined());

    const writeA = g.hold((kind, sql) => kind === 'execute' && /INSERT INTO habit_entries/.test(sql), {
      fail: true,
    });
    act(() => result.current.a.mutate({ habit, date: DATE, value: 5 }));
    await writeA.reached;
    act(() => result.current.b.mutate({ habit, date: DATE, value: 6 }));
    await letLaterWritesRun();
    writeA.release();
    await settled();

    expect(values(await truth.entries.forRange(day))).toEqual([6]);
    expect(values(result.current.q.data)).toEqual([6]);
  });

  it('P7 offline: the write still reaches the database (SAVE-6)', async () => {
    const { repos, truth, wrapper } = await world();
    const habit = await repos.habits.create({ name: 'Run', type: 'boolean', startDate: '2026-08-01' });
    const { result } = renderHook(() => ({ q: useEntries(range), set: useSetEntry() }), { wrapper });
    await waitFor(() => expect(result.current.q.data).toBeDefined());
    act(() => onlineManager.setOnline(false));
    try {
      act(() => result.current.set.mutate({ habit, date: DATE, value: 1 }));
      await waitFor(async () => expect(values(await truth.entries.forRange(day))).toEqual([1]), {
        timeout: 300,
      });
      expect(result.current.set.isPaused).toBe(false);
    } finally {
      act(() => onlineManager.setOnline(true));
    }
  });
});

describe('more cases (SAVE-2..4, NFR-34)', () => {
  it('ten quick toggles of one cell all reach the database and end in the last state', async () => {
    const { g, repos, truth, wrapper, settled } = await world();
    const habit = await repos.habits.create({ name: 'Run', type: 'boolean', startDate: '2026-08-01' });
    const { result } = renderHook(
      () => ({ q: useEntries(range), set: useSetEntry(), clear: useClearEntry() }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.q.data).toBeDefined());

    const before = g.writes();
    const lookup = g.hold((kind, sql) => kind === 'query' && /FROM habits/.test(sql));
    for (let i = 0; i < 10; i++) {
      await act(async () =>
        i % 2 === 0
          ? result.current.set.mutate({ habit, date: DATE, value: 1 })
          : result.current.clear.mutate({ habitId: habit.id, date: DATE }),
      );
      // The screen follows each toggle at once, while the writes wait.
      await waitFor(() => expect(values(result.current.q.data)).toEqual(i % 2 === 0 ? [1] : []));
    }
    expect(g.writes() - before).toBe(0);
    await letLaterWritesRun();
    lookup.release();
    await settled();

    expect(g.writes() - before).toBe(10);
    expect(values(await truth.entries.forRange(day))).toEqual([]);
    expect(values(result.current.q.data)).toEqual([]);
  });

  it('the daily view and the month grid share the queue, and both end showing the database', async () => {
    const { g, repos, truth, wrapper, settled } = await world();
    const habit = await repos.habits.create({ name: 'Pages', type: 'number', startDate: '2026-08-01' });
    const { result } = renderHook(
      () => ({
        month: useEntries(range),
        dayView: useEntries(day, [habit.id]),
        setInDay: useSetEntry(),
        setInMonth: useSetEntry(),
        clearInMonth: useClearEntry(),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.month.data && result.current.dayView.data).toBeDefined());

    const first = g.hold((kind, sql) => kind === 'execute' && /INSERT INTO habit_entries/.test(sql));
    act(() => result.current.setInDay.mutate({ habit, date: DATE, value: 5 }));
    await first.reached;
    act(() => result.current.setInMonth.mutate({ habit, date: DATE, value: 6 }));
    act(() => result.current.clearInMonth.mutate({ habitId: habit.id, date: DATE }));
    act(() => result.current.setInMonth.mutate({ habit, date: DATE, value: 7 }));
    await letLaterWritesRun();
    first.release();
    await settled();

    expect(values(await truth.entries.forRange(day))).toEqual([7]);
    expect(values(result.current.month.data)).toEqual([7]);
    expect(values(result.current.dayView.data)).toEqual([7]);
  });

  it('a failed write followed by a queued clear ends not logged', async () => {
    const { g, repos, truth, wrapper, settled } = await world();
    const habit = await repos.habits.create({ name: 'Pages', type: 'number', startDate: '2026-08-01' });
    await repos.entries.set(habit.id, DATE, 3);
    const { result } = renderHook(
      () => ({ q: useEntries(range), set: useSetEntry(), clear: useClearEntry() }),
      { wrapper },
    );
    await waitFor(() => expect(values(result.current.q.data)).toEqual([3]));

    const write = g.hold((kind, sql) => kind === 'execute' && /INSERT INTO habit_entries/.test(sql), {
      fail: true,
    });
    act(() => result.current.set.mutate({ habit, date: DATE, value: 5 }));
    await write.reached;
    act(() => result.current.clear.mutate({ habitId: habit.id, date: DATE }));
    await letLaterWritesRun();
    write.release();
    await settled();

    expect(result.current.set.isError).toBe(true);
    expect(values(await truth.entries.forRange(day))).toEqual([]);
    expect(values(result.current.q.data)).toEqual([]);
  });

  it('a failed write alone shows the database again', async () => {
    const { g, repos, truth, wrapper, settled } = await world();
    const habit = await repos.habits.create({ name: 'Pages', type: 'number', startDate: '2026-08-01' });
    await repos.entries.set(habit.id, DATE, 3);
    const { result } = renderHook(() => ({ q: useEntries(range), set: useSetEntry() }), { wrapper });
    await waitFor(() => expect(values(result.current.q.data)).toEqual([3]));

    const write = g.hold((kind, sql) => kind === 'execute' && /INSERT INTO habit_entries/.test(sql), {
      fail: true,
    });
    act(() => result.current.set.mutate({ habit, date: DATE, value: 5 }));
    await write.reached;
    await waitFor(() => expect(values(result.current.q.data)).toEqual([5]));
    write.release();
    await settled();

    expect(values(await truth.entries.forRange(day))).toEqual([3]);
    expect(values(result.current.q.data)).toEqual([3]);
  });
});

describe('duty check writes apply in order, and the screen matches the database (SAVE-2..4)', () => {
  it('P4 check, then uncheck: both end unchecked', async () => {
    const { g, repos, truth, wrapper, settled } = await world();
    // Duty checks are only open for recent days (DUTY-7), so this one uses the real today.
    const today = logicalToday(4);
    const [duty] = await repos.duties.saveDay(
      WEEKDAYS[new Date(`${today}T12:00:00`).getDay()]!,
      [{ title: 'Mop' }],
      today,
    );
    const { result } = renderHook(() => ({ q: useDutyChecks(today, today), set: useSetDutyCheck() }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.q.data).toBeDefined());

    const lookup = g.hold((kind, sql) => kind === 'query' && /FROM duties WHERE id/.test(sql));
    act(() => result.current.set.mutate({ dutyId: duty!.id, date: today, checked: true }));
    await lookup.reached;
    act(() => result.current.set.mutate({ dutyId: duty!.id, date: today, checked: false }));
    await letLaterWritesRun();
    lookup.release();
    await settled();

    expect(await truth.duties.checks(today, today)).toEqual([]);
    expect(result.current.q.data).toEqual([]);
  });
});
