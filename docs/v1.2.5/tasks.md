# Life DB V1.2.5 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V1.2.4's numbering. Each one ends with a **✅ Done when** check.

## Release plan

V1.2.5 ships as **app version 1.2.5** through the updater, a patch on 1.2.4. The life timeline moves to 1.2.6 and is named V1.2.6. It has no data migration and no export format change.

| Phases | Contents |
| --- | --- |
| 46 | The audit's proofs in the suite, failing |
| 47 | Ordered writes and reconciliation |
| 48 | Lock now saves first |
| 49 | Release |

---

## Phase 46 — Proofs first

- [x] 46.1 `gatedDriver` in `tests/helpers.ts` (from the audit file): hold a matching call, release it later, close the database the way `lock_now` does. [SAVE-5]
- [x] 46.2 `tests/writeOrder.test.tsx` (P1–P4, P7) and `tests/lockSaves.test.tsx` (P5, P6), asserting the fixed results in SAVE-5's table. Mark them `it.fails` until the phase that fixes each one, then flip them. [SAVE-5]

**✅ Done when:** the suite holds all seven proofs, and they show the 1.2.4 behaviour.

---

## Phase 47 — Ordered writes

- [x] 47.1 `networkMode: 'always'` for queries and mutations in `src/main.tsx` and `tests/render.tsx`. P7 passes. [SAVE-6]
- [x] 47.2 `ENTRY_WRITES` scope on `useSetEntry` and `useClearEntry`; `DUTY_CHECK_WRITES` on `useSetDutyCheck`. [SAVE-2]
- [x] 47.3 Entry `onSuccess` upserts (set) or removes (clear) in every covering cache; `onError` invalidates the covering caches; snapshots removed. [SAVE-3, SAVE-4, ENT-1, ENT-2]
- [x] 47.4 Duty check `onSuccess` re-applies the written state; `onError` invalidates. [SAVE-3, SAVE-4, DUTY-7]
- [x] 47.5 P1–P4 pass. Tests for ten quick toggles, two views sharing the queue, and a failure followed by a queued write. NFR-1 and NFR-33 perf tests still pass. [SAVE-5, NFR-34]

**✅ Done when:** every sequence in the audit's candidates 2 and 3 ends with the screen and the database agreeing on the last action.

---

## Phase 48 — Lock now saves first

- [x] 48.1 `flushBeforeClose` returns `{ ok }`; flushers may resolve `false`. Closing the window and installing an update keep their behaviour. [SAVE-1]
- [x] 48.2 The journal flusher reports whether the draft was saved. [SAVE-1, JRN-4]
- [x] 48.3 The app-root flusher waits for the two write scopes. [SAVE-1]
- [x] 48.4 `lockNow` flushes first, throws the SAVE-1 message when not ok, ignores a second press while waiting; the Lock button shows "Locking…". P5 and P6 pass. [SAVE-1, LOCK-7]

**✅ Done when:** typing a journal line and pressing `Ctrl/Cmd+Shift+L` at once saves the line, then locks.

---

## Phase 49 — V1.2.5 release

- [x] 49.1 Version 1.2.5 and `RELEASE_NOTES.md` in the dev PR; the merge to `main` releases it (`docs/RELEASING.md`). [DIST-2] *(Published 2026-12-25 as v1.2.5 by the automatic release workflow on the merge of #136.)*

**✅ Done when:** 1.2.5 is published.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Lock now saves first | SAVE-1 | 48 |
| Ordered writes | SAVE-2 | 47 |
| Screen matches the database | SAVE-3, SAVE-4 | 47 |
| Regression tests | SAVE-5 | 46, 47, 48 |
| No network wait | SAVE-6 | 47 |
| Changed earlier requirements | JRN-4, LOCK-7, ENT-1, ENT-2, DUTY-7 | 47, 48 |
| Non-functional | NFR-34 (plus NFR-1, NFR-33) | 47 |
