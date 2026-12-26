# Life DB V1.2.5 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Source: [state machine audit, 2026-12-25](../audits/2026-12-25-state-machines.md) (file:line references, transition tables, proofs)

## 1. Overview

```text
Lock now ──► beforeLock(): flush journal drafts + wait for queued writes (≤ 3 s)
                 ok ──► platform.lockNow() ──► reloadApp()
                 not ok ──► toast, stay unlocked

useSetEntry / useClearEntry ─┐ scope 'entries'      one write at a time, in order
useSetDutyCheck ─────────────┘ scope 'duty-checks'  (onMutate still runs at once)
      onSuccess: upsert / remove the record in every covering cache
      onError:   invalidate the covering caches (no snapshot restore)

QueryClient: networkMode 'always' for queries and mutations
```

No schema, migration, export or Rust change.

## 2. Writes in order (SAVE-2, SAVE-6)

### 2.1 Mutation scopes

TanStack Query v5 runs mutations that share a `scope.id` one at a time, in the order `mutate` was called. Their `onMutate` still runs at once (verified in `@tanstack/query-core` `mutation.js`: `onMutate` is awaited before `retryer.start()`, and only the retryer waits on `mutationCache.canRun`). So the screen updates immediately and the database writes queue.

| Hook | Scope id |
| --- | --- |
| `useSetEntry`, `useClearEntry` (`src/features/habits/entryHooks.ts`) | `'entries'` |
| `useSetDutyCheck` (`src/features/duties/hooks.ts`) | `'duty-checks'` |

- One scope per kind, not per record. A per-record scope would need a scope per call, which `useMutation` doesn't offer. Queuing every entry write in the app is safe: a write takes a few milliseconds, and the screen doesn't wait for it.
- Exported as constants (`ENTRY_WRITES`, `DUTY_CHECK_WRITES`) so SAVE-1 and the tests can refer to them.

### 2.2 Network mode

`src/main.tsx` sets `networkMode: 'always'` in `defaultOptions` for both `queries` and `mutations`. Without it, a scoped write paused by an offline event would also hold every write queued behind it.

`tests/render.tsx`'s `QueryClient` gets the same defaults, so component tests behave like the app.

## 3. The screen matches the database (SAVE-3, SAVE-4)

### 3.1 Habit entries (`entryHooks.ts`)

- **`onMutate`:** unchanged (the optimistic patch). It no longer returns a snapshot.
- **`useSetEntry` `onSuccess`:** `patchCaches(qc, saved.habitId, saved.date, upsert(saved))`, where `upsert` replaces the row for (habit, date) **or appends it when missing**. Today's `list.map` never re-adds a row that a clear or a refetch removed (audit P1).
- **`useClearEntry` `onSuccess`:** removes the row for (habit, date) from every covering cache. That's idempotent with the optimistic patch, and repairs a refetch that ran in between.
- **`onError` (both):** `qc.invalidateQueries({ predicate: (q) => isEntryKey(q.queryKey) && covers(q.queryKey, habitId, date) })`, then the toast. The refetch reads the database's truth, including writes that committed after the failed one (audit P3). Writes still queued apply after it in order, and their own `onSuccess` patches what they wrote.
- `restore` and the `Snapshot` type are removed.

### 3.2 Duty checks (`duties/hooks.ts`)

- **`onSuccess`:** re-applies the written state to every covering checks cache: present with its `checkedOn` (kept if already present) when checked, absent when unchecked.
- **`onError`:** invalidates the checks caches covering the date, then the toast.

### 3.3 Why this is enough

With the scope, writes to one record commit in the order they were made (audit P1, P2, P4). With `onSuccess` upserting and `onError` refetching, the last thing to touch a cache is either the result of the latest write or a fresh read of the database (audit P3). The state "the screen shows X, the database has Y" can no longer last past the end of the queue.

## 4. Lock now saves first (SAVE-1)

### 4.1 Flushers that report

`src/app/closeGuard.ts`:

```ts
type Flusher = () => Promise<boolean | void>;   // false: couldn't save
export function flushBeforeClose(timeoutMs = CLOSE_TIMEOUT_MS): Promise<{ ok: boolean }>
```

- `ok` is false when any flusher resolves `false`, rejects, or the timeout passes first.
- Closing the window keeps its behaviour: it closes whatever `ok` is (a stuck save never keeps the app open).
- `UpdateNotice` keeps calling it and ignores `ok`, as today.

### 4.2 The journal flusher

`useJournalDraft` registers a flusher that runs `engine.flush()` and resolves `true` when the draft then equals `lastSaved` (or is a blank new entry), `false` otherwise. `flush()` itself, used on blur and unmount, is unchanged.

### 4.3 Queued writes

A flusher registered once at the app root (`App.tsx`, inside `QueryClientProvider`) resolves when no mutation in the `ENTRY_WRITES` or `DUTY_CHECK_WRITES` scopes is pending, using `qc.getMutationCache()` and its `subscribe`. It resolves `false` if one of them ends in error while it waits.

### 4.4 `lockNow`

```ts
export async function lockNow(platform, { flush = flushBeforeClose } = {}) {
  const { ok } = await flush();
  if (!ok) throw new DomainError('validation', "Some changes couldn't be saved, so the app didn't lock. Check the journal entry, then lock again.");
  await platform.lockNow();
  platform.reloadApp();
}
```

- The callers in `Navigation.tsx` already turn a rejection into a toast.
- A module-level `locking` flag ignores a second press while the first one waits. The Lock button shows "Locking…" and is disabled meanwhile.
- The order matters: the database closes only after the flush settles, so no save can lose the race to `lock_now` (audit P6).

## 5. Testing

- **Regression tests (SAVE-5):** `tests/writeOrder.test.tsx` and `tests/lockSaves.test.tsx` bring in the audit's gated driver (`gatedDriver` in `tests/helpers.ts`, shared) and P1–P7, each asserting the fixed result in the requirements' table. Each test should first be added failing against 1.2.4 behaviour, then pass with the fix.
- **More cases:**
  - ten quick toggles of one boolean cell end in the last state, in the database and on screen (NFR-34);
  - writes in the daily view and the month grid share the queue (two hook instances, one scope);
  - a failed write followed by a queued one: the screen ends at the queued write's value;
  - `flushBeforeClose` returns `ok: false` for a `false` flusher, a rejection and the timeout; closing the window still closes;
  - Lock now pressed twice while waiting locks once.
- **Perf:** the existing daily-view tests (NFR-1, NFR-33) are unchanged and must still pass.

## 6. Open questions

None at the moment. The 3-second limit matches the close guard's. Change `CLOSE_TIMEOUT_MS` to change both.
