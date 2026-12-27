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

- [ ] 68.1 `BootUpdate`: the platform `Pick` gains `checkForUpdate`, `restartApp` and `log`; states and transitions; release notes; progress; error messages with *Try again* and *Open download page* (`RELEASES_URL`); live region and focus. Wired into `BootScreen`'s `too-new` case. [UPD-1..3, NFR-48, NFR-49]
- [ ] 68.2 `useReconnectUpdateCheck` in `updates.ts`, called from `UpdateNotice`. [UPD-4, DIST-2]
- [ ] 68.3 Tests: `BootUpdate.test.tsx` for every outcome with a fake platform and no providers; the `too-new` screen; reconnect check cases; axe. [UPD-1..4, NFR-48, NFR-49]

**✅ Done when:** in a test build opened on data from a newer schema, *Update now* finds, installs and restarts into the newer release. Unplugging the network during the check shows the check-failed message, and *Try again* works once it's back.

---

## Phase 69 — V1.3.3 release

- [ ] 69.1 Version 1.3.3 and `RELEASE_NOTES.md` in the dev PR; the merge to `main` releases it (`docs/RELEASING.md`). [DIST-2]

**✅ Done when:** 1.3.3 is published.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Update from the "Please update" screen | UPD-1..3 | 68 |
| Retry when back online | UPD-4 | 68 |
| Changed earlier requirements | DIST-2 | 68 |
| Non-functional | NFR-48, NFR-49 (plus earlier NFRs) | 68 |
