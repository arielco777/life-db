# Audit: implicit state machines (2026-12-25)

> Ran against `dev` at `d18a5c6` (app version 1.2.4). Its top three findings, and finding 15 (found while writing the fix), are fixed by [V1.2.5](../v1.2.5/requirements.md). Keep this file to compare against when the audit is run again.

## The prompt

To run the audit again, give an agent this prompt as written:

> Find all of the implicit state machines in my app (boolean clusters, nullable fields that gate other fields, out-of-order async mutations, and ad-hoc if/switch flows). For each candidate, cite file:line, list the states/events, show a transition table, and rank the impossible or buggy states by impact. Do not edit code yet.Before changing any code, prove which invalid transitions in the top 3 candidates can actually be reached under retries, cancellations, or out-of-order responses.

## Why writes can arrive out of order

- Every database call from the UI (`db_query`, `db_execute`, `db_transaction`) is an async Tauri command (`src-tauri/src/commands.rs:91-117`). The calls compete for one `Mutex<Connection>` (`src-tauri/core/src/db.rs:20`), which doesn't serve them in the order they arrived.
- A repository write often takes several round trips:
  - a habit entry save takes 3: look up the habit, upsert, read back (`entries.ts:61-91`);
  - a clear takes 1 (`entries.ts:92-99`);
  - a duty check takes 2: look up the duty, upsert (`duties.ts:153-183`).
- So two quick actions on the same record can commit in the wrong order. In normal use each round trip takes about a millisecond, so this needs the database or the UI thread to be busy at that moment. CI measured saves at 170 ms.

## Ranking

| Rank | Candidate | Proven | Impact |
| --- | --- | --- | --- |
| 1 | Journal draft vs Lock now | P5, P6 | High: typed text lost, at normal speed |
| 2 | Habit entry cell, optimistic | P1, P2, P3 | High: silent wrong data |
| 3 | Duty check, optimistic | P4 | Medium-high: silent wrong data |
| 4 | Goal edits and milestone ticks | — | Medium-low |
| 5 | Settings changes | — | Low |
| 6 | Goal status vs completion date | — | Low |
| 7 | Goal progress mode vs its fields | — | Low |
| 8 | Journal first save (create) | — | Low |
| 9 | Import plan, then apply | — | Low |
| 10 | Boot twice in development | — | Dev only |
| 11 | Turning on the app lock | — | None |
| 12 | Lock screen | — | None |
| 13 | Number input draft | — | None |
| 14 | Search box and filters | — | None |
| 15 | Every mutation pauses while offline (found while writing V1.2.5) | P7 | High: writes held in memory, lost if the app closes offline |

`src/app/boot.ts` (`BootResult`) and the import dialog's `Step` (`ImportSection.tsx:74-78`) already use one explicit state with named cases (a discriminated union). They are the model the others could follow.

## 1. Journal draft vs Lock now

**Where:**
- `src/features/lock/AppLockSection.tsx:20-23` (`lockNow`), called from `src/app/Navigation.tsx:68` (Ctrl/Cmd+Shift+L) and `:86` (the button);
- `src/features/journal/useJournalDraft.ts:129-146` (the debounce, and saving on unmount and app close);
- `src/app/closeGuard.ts:21-41`;
- `src-tauri/src/commands.rs:408-416` (`lock_now` sets the database to `None`);
- for comparison, `src/features/updates/UpdateNotice.tsx:37` runs `flushBeforeClose()` before installing.

**States:** `idle`, `dirty` (typed, waiting 800 ms), `saving`, `saved`, `error`. Lock now adds "database closed", then a page reload.

**Events:** a change, the debounce firing, blur, unmount, app close, update install, Lock now.

| From | Event | To | OK? |
| --- | --- | --- | --- |
| dirty | 800 ms pause | saving → saved | ✅ |
| dirty | window close | closeGuard saves first → saved | ✅ |
| dirty | update install | `flushBeforeClose()` saves first | ✅ |
| **dirty** | **Lock now** | database closed; the timer fires → **error** → reload | ❌ text lost |
| **saving** | **Lock now** wins the mutex | the save fails → **error** → reload | ❌ text lost |

**Proven:** P5 (Lock now within the 800 ms debounce) and P6 (a save started by leaving the text box, with Lock now getting the database first).

**Reachability:** certain at normal speed. This breaks JRN-4's promise that nothing typed is lost.

## 2. Habit entry cell (set, clear, optimistic)

**Where:**
- `src/features/habits/entryHooks.ts:71-89`: the optimistic patch of every cached window;
- `:90-93`: after success, the cache is updated with `list.map` only, so a row that is missing is never re-added;
- `:98-101`: on failure, every window is restored to its snapshot from before this mutation;
- `src/data/sqlite/repositories/entries.ts:61-99`;
- callers: `HabitEntryField.tsx:29-30`, `MonthGrid.tsx:72-73`, `BooleanToggle.tsx:17` (a click toggles between set 1 and clear).

**States per (habit, date):** in the database, not logged or logged(v); on screen, not logged or logged(v), which can differ.

**Events:** set(v), clear, a write committing, a write failing, the readback.

| Sequence | Database | Screen | Test |
| --- | --- | --- | --- |
| set(1), then clear; the clear commits first | **logged 1** | **not logged** | P1 ✅ reached |
| set(5), then set(6); they commit in reverse | 5 | 5 (the user's 6 is lost) | P2 ✅ reached |
| A = set(5) pending, B = set(6) succeeds, then A fails | **6** | **not logged** (A's snapshot wipes B) | P3 ✅ reached |

**Impact:** streaks, analytics, goal pace and connections read the database while the user sees the opposite. Nothing corrects the screen until a reload, because entry queries have `staleTime: Infinity` (`src/main.tsx:23`) and are never invalidated after a write.

## 3. Duty check (check, uncheck, optimistic)

**Where:**
- `src/features/duties/hooks.ts:56-78`: an optimistic patch and a snapshot restore on error; no `onSuccess`, no invalidation;
- `src/data/sqlite/repositories/duties.ts:153-183`: the duty lookup, then the upsert or soft delete.

**States per (duty, date):** unchecked, checked (on time or late), on screen and in the database.

| Sequence | Database | Screen | Test |
| --- | --- | --- | --- |
| check, then uncheck; the uncheck commits first | **checked** | **unchecked** | P4 ✅ reached |
| A pending, B succeeds, A fails | B's state | A's snapshot (the state before A) | By the same structure as P3 |

**Impact:** the navigation badge and Today's banner use the cache and agree with the screen. The "missed last week" mark, the duty stats and exports read the database.

## 4. Goal edits and milestone ticks

**Where:** `src/features/goals/hooks.ts:67-168` (`useGoalActions`: `patchCached`, `toggleMilestone`, `reorderMilestones`).

**States:** a milestone is done or not done; the goal is in the cache and in the database.

| Sequence | Result |
| --- | --- |
| tick, untick, committed in reverse | The database ends ticked. The `onSettled` invalidation then refetches, so the screen shows the database's state, after a flicker. The user's last action can still lose |
| A settles and refetches while B is pending | The refetch can briefly show B undone until B settles |

## 5. Settings changes

**Where:** `src/features/settings/hooks.ts:44-63`.

Two quick changes to the same key can commit in reverse. `onSettled` invalidates, so the screen shows the database, which may not be the user's last choice (for example the theme).

## 6. Goal status vs completion date

**Where:** `src/data/sqlite/repositories/goals.ts:351` (create) and `:378-379` (update); the `goals` table in `0001_init.sql` has no CHECK tying `status` to `completed_at`.

| status | completed_at | Valid? |
| --- | --- | --- |
| completed | set | ✅ |
| completed | null | ❌ Representable; can arrive through import |
| any other | set | ❌ Representable; can arrive through import |

## 7. Goal progress mode vs its fields

**Where:** the `goals` table (`progress_manual`, `progress_current`, `progress_target`, `progress_unit` are all nullable whatever `progress_mode` is); `src/domain/services/progress.ts:25-49`.

Numeric mode without a target is representable. It is handled: it shows "No target set" and has no pace.

## 8. Journal first save

**Where:** `src/features/journal/useJournalDraft.ts:93-99`.

| From | Event | To |
| --- | --- | --- |
| no id | create succeeds, reply lost | the entry exists but `id` stays unset; the next save creates a second entry |

Low: it needs an IPC failure after the commit.

## 9. Import plan, then apply

**Where:** `src/features/transfer/ImportSection.tsx:140` (plan) and `:150-155` (backup, apply).

The plan is computed at preview time and applied later. The database could change in between, but the open dialog blocks other edits.

## 10. Boot twice in development

**Where:** `src/main.tsx:28-30`. React's StrictMode runs the effect twice in development, so `boot()` (and `migrate()`) can run twice at the same time. This doesn't happen in release builds.

## 11–14. No reachable bad state

| # | Candidate | Where | Why it's fine |
| --- | --- | --- | --- |
| 11 | Turning on the app lock | `AppLockSection.tsx:224-252` (`chosen`, `busy`, `error`) | Closing is blocked while busy, and an error clears on retry |
| 12 | Lock screen | `LockScreen.tsx:39-72` (`mode`, `busy`, `error`, the wait timer) | The input is disabled while waiting, and the states stay consistent |
| 13 | Number input draft | `src/features/habits/inputs/useDraft.ts:20-68` (`draft`, `invalid`) | Consistent. It feeds candidate 2's races, but has none of its own |
| 14 | Search box and filters | `src/features/search/SearchProvider.tsx:49-52` (`open`, `filtersOpen`) | Every combination of the two is valid |

## 15. Every mutation pauses while offline

Found after the audit, while writing V1.2.5.

**Where:** `src/main.tsx:22-24`. The `QueryClient` sets no `networkMode`, so TanStack Query's default, `'online'`, applies. When the system reports that it's offline (Wi-Fi drops), every mutation pauses before its `mutationFn` runs.

**States per mutation:** `pending` (running), `pending` and `isPaused` (waiting for the network), `success`, `error`.

| From | Event | To | OK? |
| --- | --- | --- | --- |
| pending | the write finishes | success | ✅ |
| **pending, paused** (offline) | back online | the write runs | ⚠️ late |
| **pending, paused** | the app closes or reloads | **never written**; the close guard only waits for journal drafts | ❌ lost |

The optimistic patch is already on screen, so the user sees the change saved. The journal's autosave calls the repository directly and isn't affected. Habit entries, duty checks, goals, settings, habits, categories and tags all are.

**Proven:** P7. With `onlineManager.setOnline(false)`, a set entry is on screen, the mutation is paused, and the database has nothing.

## Proofs

The proofs are tests against the real repositories and hooks, over an in-memory SQLite driver wrapped so that chosen calls can be held and released in a different order. That is what the Rust mutex allows. "Lock now" is simulated by failing every later call, as `lock_now` does. All six passed on `d18a5c6`:

| Test | Shows | Result |
| --- | --- | --- |
| P1 | set(1), then clear | database `[1]`, screen `[]` |
| P2 | set(5), then set(6), committed in reverse | database `[5]`, screen `[5]` |
| P3 | A fails after B succeeded | database `[6]`, screen `[]` |
| P4 | check, then uncheck | database 1 check, screen 0 |
| P5 | Lock now during the debounce | 0 flushers run, status `error`, reload called, 0 entries |
| P6 | Lock now wins against an in-flight save | status `error`, reload called, 0 entries |
| P7 | Offline: an entry save | paused, screen 1, database 0 (second file below) |

To rerun them, save the first file below as `tests/zz-statemachine.proof.test.tsx` and the second as `tests/zz-offline.proof.test.tsx`, and run `npx vitest run tests/zz-*.proof.test.tsx`. After V1.2.5, P1–P7 should fail as written. V1.2.5 turns them into regression tests that assert the fixed behaviour (SAVE-5).

```tsx
// @vitest-environment jsdom
/**
 * Throwaway reachability proofs (not for the repo). Real repositories, real hooks, an
 * in-memory SQLite driver wrapped so chosen calls can be held and released in another
 * order: what the Rust side can do, since every db_* command is `#[tauri::command(async)]`
 * and they race for one `Mutex<Connection>`, which has no FIFO guarantee.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createNodeDriver } from './nodeDriver';
import { fakeClock } from './helpers';
import { fakePlatform } from './fakePlatform';
import { createRepositories, migrate } from '@/data/sqlite';
import type { SqlDriver, SqlParam, SqlStatement } from '@/data/driver';
import { RepositoryProvider } from '@/app/RepositoryProvider';
import { onAppClose } from '@/app/closeGuard';
import { ToastProvider } from '@/ui/Toast';
import { entryKeys, useClearEntry, useEntries, useSetEntry } from '@/features/habits/entryHooks';
import { useDutyChecks, useSetDutyCheck } from '@/features/duties/hooks';
import { useToday } from '@/features/settings/hooks';
import { useJournalDraft } from '@/features/journal/useJournalDraft';
import { lockNow } from '@/features/lock/AppLockSection';
import type { Weekday } from '@/domain/types';

type Hold = { match: (kind: string, sql: string) => boolean; used: boolean; reached: () => void; gate: Promise<void> };

function gatedDriver(inner: SqlDriver) {
  const holds: Hold[] = [];
  let closed = false;
  const log: string[] = [];
  const pass = async <T,>(kind: string, sql: string, run: () => Promise<T>): Promise<T> => {
    if (closed) throw new Error('The database is not open.');
    const h = holds.find((x) => !x.used && x.match(kind, sql));
    if (h) {
      h.used = true;
      h.reached();
      await h.gate;
    }
    if (closed) throw new Error('The database is not open.');
    log.push(`${kind} ${sql.replace(/\s+/g, ' ').slice(0, 60)}`);
    return run();
  };
  const driver: SqlDriver = {
    query: (sql: string, params?: SqlParam[]) => pass('query', sql, () => inner.query(sql, params)),
    execute: (sql: string, params?: SqlParam[]) => pass('execute', sql, () => inner.execute(sql, params)),
    transaction: (st: SqlStatement[]) => pass('transaction', st[0]?.sql ?? '', () => inner.transaction(st)),
    runScript: (sql: string) => inner.runScript(sql),
  } as SqlDriver;
  return {
    driver,
    log,
    /** Holds the next call matching `match` until `release()`; `reached` resolves when it's held. */
    hold(match: Hold['match']) {
      let release!: () => void;
      let reached!: () => void;
      const reachedP = new Promise<void>((r) => (reached = r));
      const gate = new Promise<void>((r) => (release = r));
      holds.push({ match, used: false, reached, gate });
      return { reached: reachedP, release };
    },
    /** What lock_now does to the Rust state: every later call fails with not_open. */
    close: () => (closed = true),
  };
}

async function world() {
  const inner = createNodeDriver();
  const clock = fakeClock('2026-08-14T12:00:00');
  await migrate(inner, { clock });
  const g = gatedDriver(inner);
  const repos = createRepositories(g.driver, clock);
  const raw = createRepositories(inner, clock); // reads the truth, never held
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <RepositoryProvider repos={repos}>
      <QueryClientProvider client={qc}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    </RepositoryProvider>
  );
  return { g, repos, raw, qc, wrapper, clock };
}

const range = { from: '2026-08-01', to: '2026-08-31' };

describe('Candidate: habit entry cell (set / clear, optimistic)', () => {
  it('P1 set(1) then clear: DB ends logged, UI shows not logged (out-of-order commit)', async () => {
    const { g, repos, raw, wrapper } = await world();
    const habit = await repos.habits.create({ name: 'Run', type: 'boolean', startDate: '2026-08-01' });
    const { result } = renderHook(
      () => ({ q: useEntries(range), set: useSetEntry(), clear: useClearEntry() }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.q.data).toBeDefined());

    // Hold set()'s first hop (habits.get) so clear's single UPDATE wins the mutex first.
    const hop1 = g.hold((k, sql) => k === 'query' && /FROM habits/.test(sql));
    act(() => result.current.set.mutate({ habit, date: '2026-08-14', value: 1 }));
    await hop1.reached;
    await act(async () => {
      await result.current.clear.mutateAsync({ habitId: habit.id, date: '2026-08-14' });
    });
    hop1.release();
    await waitFor(() => expect(result.current.set.isSuccess).toBe(true));

    const db = await raw.entries.forRange({ from: '2026-08-14', to: '2026-08-14' });
    const ui = result.current.q.data!.filter((e) => e.date === '2026-08-14');
    console.info('P1 DB:', db.map((e) => e.value), 'UI:', ui.map((e) => e.value), 'order:', g.log.slice(-4));
    expect(db.map((e) => e.value)).toEqual([1]); // the user's last action (clear) was lost
    expect(ui).toEqual([]); // and the UI says the opposite
  });

  it('P2 set(5) then set(6) committed out of order: last write loses, UI agrees with the stale DB', async () => {
    const { g, repos, raw, wrapper } = await world();
    const habit = await repos.habits.create({ name: 'Pages', type: 'number', unit: 'pages', startDate: '2026-08-01' });
    const { result } = renderHook(() => ({ q: useEntries(range), set: useSetEntry() }), { wrapper });
    await waitFor(() => expect(result.current.q.data).toBeDefined());

    const first = g.hold((k, sql) => k === 'execute' && /INSERT INTO habit_entries/.test(sql));
    act(() => result.current.set.mutate({ habit, date: '2026-08-14', value: 5 }));
    await first.reached;
    await act(async () => {
      await result.current.set.mutateAsync({ habit, date: '2026-08-14', value: 6 });
    });
    first.release();
    await waitFor(() => expect(result.current.set.isIdle || result.current.set.isSuccess).toBe(true));
    await act(async () => new Promise((r) => setTimeout(r, 20)));

    const db = await raw.entries.forRange({ from: '2026-08-14', to: '2026-08-14' });
    const ui = result.current.q.data!.filter((e) => e.date === '2026-08-14');
    console.info('P2 DB:', db.map((e) => e.value), 'UI:', ui.map((e) => e.value));
    expect(db.map((e) => e.value)).toEqual([5]);
    expect(ui.map((e) => e.value)).toEqual([5]);
  });

  it('P3 A fails after B was applied: rollback wipes B, B succeeds, UI shows not logged while DB has B', async () => {
    const { g, repos, raw, wrapper } = await world();
    const habit = await repos.habits.create({ name: 'Pages', type: 'number', unit: 'pages', startDate: '2026-08-01' });
    const { result } = renderHook(() => ({ q: useEntries(range), a: useSetEntry(), b: useSetEntry() }), { wrapper });
    await waitFor(() => expect(result.current.q.data).toBeDefined());

    // A's write fails (any transient error: lock_now closing the DB, SQLITE_BUSY during a backup…).
    const failA = g.hold((k, sql) => k === 'execute' && /INSERT INTO habit_entries/.test(sql));
    act(() => result.current.a.mutate({ habit, date: '2026-08-14', value: 5 }));
    await failA.reached; // A is optimistic (snapshot S0 = no entry) and waiting
    act(() => result.current.b.mutate({ habit, date: '2026-08-14', value: 6 })); // B snapshot S1 = A's row
    await waitFor(() => expect(result.current.b.isSuccess).toBe(true));
    g.close(); // the held A now fails
    failA.release();
    await waitFor(() => expect(result.current.a.isError).toBe(true));

    const db = await raw.entries.forRange({ from: '2026-08-14', to: '2026-08-14' });
    const ui = result.current.q.data!.filter((e) => e.date === '2026-08-14');
    console.info('P3 DB:', db.map((e) => e.value), 'UI:', ui.map((e) => e.value));
    expect(db.map((e) => e.value)).toEqual([6]);
    expect(ui).toEqual([]);
  });
});

describe('Candidate: duty check (check / uncheck, optimistic, no reconcile)', () => {
  it('P4 check then uncheck: DB ends checked, UI unchecked, nothing ever refetches', async () => {
    const { g, repos, raw, wrapper } = await world();
    const { result: t } = renderHook(() => useToday(), { wrapper });
    await waitFor(() => expect(t.current).toBeTruthy());
    const today = t.current;
    const wd = (['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as Weekday[])[new Date(`${today}T12:00:00`).getDay()]!;
    const day = await repos.duties.saveDay(wd, [{ title: 'Mop' }], today);
    const duty = day[0] ?? (await repos.duties.list()).find((d) => d.weekday === wd)!;

    const { result } = renderHook(() => ({ q: useDutyChecks(today, today), set: useSetDutyCheck() }), { wrapper });
    await waitFor(() => expect(result.current.q.data).toBeDefined());

    const hop1 = g.hold((k, sql) => k === 'query' && /FROM duties WHERE id/.test(sql));
    act(() => result.current.set.mutate({ dutyId: duty.id, date: today, checked: true }));
    await hop1.reached;
    // The uncheck's own lookup passes; it commits before the check does.
    await act(async () => {
      await result.current.set.mutateAsync({ dutyId: duty.id, date: today, checked: false });
    });
    hop1.release();
    await act(async () => new Promise((r) => setTimeout(r, 20)));

    const db = await raw.duties.checks(today, today);
    console.info('P4 DB:', db.length, 'UI:', result.current.q.data!.length);
    expect(db).toHaveLength(1);
    expect(result.current.q.data).toHaveLength(0);
  });
});

describe('Candidate: journal draft vs lock now', () => {
  it('P5 typing then Lock now within the debounce: the text never reaches the DB', async () => {
    const { g, raw, wrapper } = await world();
    const flusher = vi.fn(async () => {});
    const off = onAppClose(flusher);
    const { result } = renderHook(() => useJournalDraft({ defaultDate: '2026-08-14' }), { wrapper });
    act(() => result.current.change({ body: 'Today I learned something I must not lose.' }));
    expect(result.current.status).toBe('dirty');

    const platform = fakePlatform();
    platform.lockNow.mockImplementation(async () => {
      g.close(); // lock_now: state.db = None
    });
    await act(async () => lockNow(platform));
    await act(async () => new Promise((r) => setTimeout(r, 900))); // the debounce fires on a closed DB

    console.info('P5 flushers run by lockNow:', flusher.mock.calls.length, 'status:', result.current.status, 'reload:', platform.reloadApp.mock.calls.length);
    expect(flusher).not.toHaveBeenCalled(); // update install calls flushBeforeClose; lock doesn't
    expect(platform.reloadApp).toHaveBeenCalled();
    expect((await raw.journal.list()).entries).toHaveLength(0);
    off();
  });

  it('P6 blur save in flight when Lock now wins the mutex: the save fails, then the page reloads', async () => {
    const { g, raw, wrapper } = await world();
    const { result } = renderHook(() => useJournalDraft({ defaultDate: '2026-08-14' }), { wrapper });
    act(() => result.current.change({ body: 'Half a page of notes.' }));
    const firstWrite = g.hold((k) => k === 'execute' || k === 'transaction');
    let saving!: Promise<void>;
    act(() => {
      saving = result.current.flush(); // the blur from clicking "Lock"
    });
    await firstWrite.reached;
    const platform = fakePlatform();
    platform.lockNow.mockImplementation(async () => g.close());
    await act(async () => lockNow(platform));
    firstWrite.release();
    await act(async () => saving);

    console.info('P6 status:', result.current.status, 'reload:', platform.reloadApp.mock.calls.length);
    expect(result.current.status).toBe('error');
    expect(platform.reloadApp).toHaveBeenCalled();
    const list = await raw.journal.list();
    expect(list.entries).toHaveLength(0);
  });
});
```

```tsx
// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { setup } from './helpers';
import { RepositoryProvider } from '@/app/RepositoryProvider';
import { ToastProvider } from '@/ui/Toast';
import { useEntries, useSetEntry } from '@/features/habits/entryHooks';

it('P7 offline (Wi-Fi drops): an entry save shows on screen but never reaches the DB', async () => {
  const { repos } = await setup();
  const habit = await repos.habits.create({ name: 'Run', type: 'boolean', startDate: '2026-08-01' });
  const qc = new QueryClient(); // the app's own defaults: no networkMode set (src/main.tsx:22-24)
  const wrapper = ({ children }: { children: ReactNode }) => (
    <RepositoryProvider repos={repos}><QueryClientProvider client={qc}><ToastProvider>{children}</ToastProvider></QueryClientProvider></RepositoryProvider>
  );
  const r = { from: '2026-08-01', to: '2026-08-31' };
  const { result } = renderHook(() => ({ q: useEntries(r), set: useSetEntry() }), { wrapper });
  await waitFor(() => expect(result.current.q.data).toBeDefined());
  act(() => onlineManager.setOnline(false));
  act(() => result.current.set.mutate({ habit, date: '2026-08-14', value: 1 }));
  await act(async () => new Promise((res) => setTimeout(res, 200)));
  const db = await repos.entries.forRange({ from: '2026-08-14', to: '2026-08-14' });
  console.info('P7 paused:', result.current.set.isPaused, 'screen:', result.current.q.data!.length, 'DB:', db.length);
  expect(result.current.set.isPaused).toBe(true);
  expect(result.current.q.data).toHaveLength(1);
  expect(db).toHaveLength(0);
  act(() => onlineManager.setOnline(true));
});
```
