# Life DB V1.3.3 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V1.3.2's numbering. Each one ends with a **✅ Done when** check.

## Release plan

V1.3.3 ships as **app version 1.3.3** through the updater. It has no data migration and no export format change.

| Phases | Contents |
| --- | --- |
| 68 | Update from the "Please update" screen; retry when back online |
| 69 | Release |

---

## Phase 68 — Updates

- [x] 68.1 `BootUpdate`: the platform `Pick` gains `checkForUpdate`, `restartApp` and `log`; states and transitions; release notes; progress; error messages (check, none, install, restart) with *Try again* and *Open download page* (`RELEASES_URL`); live region and focus. Wired into `BootScreen`'s `too-new` case, which also gains the `<Actions>` row. Capability: add `https://github.com/arielco777/life-db/releases/*` to `opener:allow-open-url` in `src-tauri/capabilities/default.json` and update its description. [UPD-1..3, DIST-4, NFR-48, NFR-49]
- [x] 68.2 `useReconnectUpdateCheck` in `updates.ts` with `useEffectEvent`, called from `UpdateNotice`. *(Its "already checking" guard uses `useIsMutating` on a shared `['update', 'check']` mutation key, so it also sees the daily check and Check now.)* [UPD-4, DIST-2]
- [x] 68.3 Tests: `BootUpdate.test.tsx` for every outcome (restart failure included) with a fake platform and no providers, and the `too-new` screen (the shared `tests/fakePlatform.ts` already had `checkForUpdate`, `restartApp` and `log`); reconnect cases with `window.dispatchEvent(new Event('online'))`; `tests/network.test.ts` allows the releases pages; axe. [UPD-1..4, NFR-48, NFR-49]

Checking *Update now* for real needs an installed, signed older build and a published newer release, so it's a manual check listed in the release PR.

**✅ Done when:** in a test build opened on data from a newer schema, *Update now* finds, installs and restarts into the newer release. Unplugging the network during the check shows the check-failed message, and *Try again* works once it's back.

---

## Phase 69 — V1.3.3 release

- [x] 69.1 Version 1.3.3 and `RELEASE_NOTES.md` in the dev PR; the merge to `main` releases it (`docs/RELEASING.md`). [DIST-2] *(Published 2026-12-27 as v1.3.3 by the automatic release workflow on the merge of #177.)*

**✅ Done when:** 1.3.3 is published.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Update from the "Please update" screen | UPD-1..3 | 68 |
| Retry when back online | UPD-4 | 68 |
| Changed earlier requirements | DIST-2, DIST-4 | 68 |
| Non-functional | NFR-48, NFR-49 (plus earlier NFRs) | 68 |
