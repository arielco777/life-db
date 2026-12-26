// @vitest-environment jsdom
/**
 * V1.2.5 SAVE-1, SAVE-5: the state machine audit's proofs P5 and P6
 * (docs/audits/2026-12-25-state-machines.md), asserting the fixed behaviour. Lock now is
 * simulated the way `lock_now` behaves: every later database call fails as not open.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { fakePlatform } from './fakePlatform';
import { fakeClock, gatedDriver } from './helpers';
import { createNodeDriver } from './nodeDriver';
import { createQueryClient } from '@/app/queryClient';
import { useQueuedWritesFlusher } from '@/app/queuedWrites';
import { RepositoryProvider } from '@/app/RepositoryProvider';
import { createRepositories, migrate } from '@/data/sqlite';
import { useSetEntry } from '@/features/habits/entryHooks';
import { useJournalDraft } from '@/features/journal/useJournalDraft';
import { LOCK_NOT_SAVED, lockNow } from '@/features/lock/AppLockSection';
import { ToastProvider } from '@/ui/Toast';

async function world() {
  const inner = createNodeDriver();
  const clock = fakeClock('2026-08-14T12:00:00');
  await migrate(inner, { clock });
  const g = gatedDriver(inner);
  const repos = createRepositories(g.driver, clock);
  const truth = createRepositories(inner, clock);
  const qc = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <RepositoryProvider repos={repos}>
      <QueryClientProvider client={qc}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    </RepositoryProvider>
  );
  const platform = fakePlatform();
  platform.lockNow.mockImplementation(async () => g.close());
  return { g, truth, wrapper, platform };
}

describe('Lock now saves first (SAVE-1)', () => {
  it('P5 Lock now during the typing pause: the text is saved, then the app locks', async () => {
    const { truth, wrapper, platform } = await world();
    const { result, unmount } = renderHook(() => useJournalDraft({ defaultDate: '2026-08-14' }), { wrapper });
    act(() => result.current.change({ body: 'Today I learned something I must not lose.' }));
    expect(result.current.status).toBe('dirty');

    await act(() => lockNow(platform));

    const { entries } = await truth.journal.list();
    expect(entries.map((e) => e.body)).toEqual(['Today I learned something I must not lose.']);
    expect(platform.lockNow).toHaveBeenCalledOnce();
    expect(platform.reloadApp).toHaveBeenCalledOnce();
    unmount();
  });

  it('P6 Lock now while a save fails: the app stays unlocked and the text stays', async () => {
    const { g, truth, wrapper, platform } = await world();
    const { result, unmount } = renderHook(() => useJournalDraft({ defaultDate: '2026-08-14' }), { wrapper });
    act(() => result.current.change({ body: 'Half a page of notes.' }));
    const write = g.hold((kind) => kind === 'execute' || kind === 'transaction', { fail: true });

    let locking!: Promise<void>;
    act(() => {
      locking = lockNow(platform);
      locking.catch(() => {});
    });
    // Before V1.2.5, Lock now didn't save at all: it finished without reaching the write.
    await act(() => Promise.race([write.reached, locking.catch(() => {})]));
    write.release();

    await act(() =>
      expect(locking).rejects.toThrow("Some changes couldn't be saved, so the app didn't lock."),
    );
    expect(platform.lockNow).not.toHaveBeenCalled();
    expect(platform.reloadApp).not.toHaveBeenCalled();
    expect(result.current.status).toBe('error');
    expect(result.current.draft.body).toBe('Half a page of notes.');
    expect((await truth.journal.list()).entries).toEqual([]);
    unmount();
  });

  it('waits for a queued habit write, then locks', async () => {
    const { g, truth, wrapper, platform } = await world();
    const habit = await truth.habits.create({ name: 'Run', type: 'boolean', startDate: '2026-08-01' });
    const { result, unmount } = renderHook(
      () => {
        useQueuedWritesFlusher();
        return useSetEntry();
      },
      { wrapper },
    );
    const write = g.hold((kind, sql) => kind === 'execute' && /INSERT INTO habit_entries/.test(sql));
    act(() => result.current.mutate({ habit, date: '2026-08-14', value: 1 }));
    await write.reached;

    let locking!: Promise<void>;
    act(() => {
      locking = lockNow(platform);
    });
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(platform.lockNow).not.toHaveBeenCalled();
    write.release();
    await act(() => locking);

    expect(await truth.entries.forRange({ from: '2026-08-14', to: '2026-08-14' })).toHaveLength(1);
    expect(platform.lockNow).toHaveBeenCalledOnce();
    unmount();
  });

  it('stays unlocked when a queued habit write fails', async () => {
    const { g, truth, wrapper, platform } = await world();
    const habit = await truth.habits.create({ name: 'Run', type: 'boolean', startDate: '2026-08-01' });
    const { result, unmount } = renderHook(
      () => {
        useQueuedWritesFlusher();
        return useSetEntry();
      },
      { wrapper },
    );
    const write = g.hold((kind, sql) => kind === 'execute' && /INSERT INTO habit_entries/.test(sql), {
      fail: true,
    });
    act(() => result.current.mutate({ habit, date: '2026-08-14', value: 1 }));
    await write.reached;

    let locking!: Promise<void>;
    act(() => {
      locking = lockNow(platform);
      locking.catch(() => {});
    });
    write.release();
    await act(() => expect(locking).rejects.toThrow(LOCK_NOT_SAVED));
    expect(platform.lockNow).not.toHaveBeenCalled();
    unmount();
  });
});
