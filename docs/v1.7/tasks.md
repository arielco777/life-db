# Life DB V1.7 — Tasks

> Requirements: [`requirements.md`](./requirements.md) · Design: [`design.md`](./design.md)
>
> Each task lists the requirement IDs it satisfies in brackets. Phases continue V1.6's numbering. Each one ends with a **✅ Done when** check.

## Release plan

V1.7 ships as **app version 1.1.7** through the updater (spec versions that add to V1 keep the app on 1.1.x). It has no data migration and no export format change.

| Phases | Contents |
| --- | --- |
| 25 | Navigation drawer |
| 26 | Release |

---

## Phase 25 — Navigation drawer

- [x] 25.1 `NavContents` extracted from `Shell` (brand, links, Duties badge, Debug, Lock). The lock shortcut moves to `Shell`. `useMediaQuery` hook in `src/ui/`. The wide sidebar renders `NavContents` and looks and behaves as before. [NAV-4, LOCK-7]
- [x] 25.2 Narrow layout: top bar with the menu button and the current section's name; the bottom-bar CSS removed. [NAV-1, NAV-2, NFR-20]
- [x] 25.3 `NavDrawer`: slides in from the left at `min(75vw, 360px)` over a scrim; closes on backdrop, Escape, ✕, menu button, link and route change; closed by default and when the window grows past 767 px; `inert` page behind; reduced-motion support. `trapFocus` helper shared with `ConfirmDialog`. `--scrim` and `--z-drawer` tokens. [NAV-3..6, NAV-8, NFR-19]
- [x] 25.4 Duties badge and its label on the menu button; `Ctrl/Cmd+K` and `Ctrl/Cmd+Shift+L` close the drawer first. [NAV-7, NAV-8]
- [ ] 25.5 Component tests and axe (design §3). Manual check at 360, 500 and 767 px, both themes, with reduced motion, with the lock on and in a development build. [NAV-1..8, NFR-7, NFR-8]

**✅ Done when:** on a narrow window every page is one tap on ☰ and one on its link away, nothing scrolls sideways, and the wide sidebar is unchanged.

---

## Phase 26 — V1.7 release

- [x] 26.1 Version 1.1.7 and `RELEASE_NOTES.md` in the dev PR; the merge to `main` releases it (`docs/RELEASING.md`). [DIST-2] *(Published 2026-12-06 as v1.1.7 by the automatic release workflow on the merge of #85.)*

**✅ Done when:** 1.1.7 is published.

---

## Requirement coverage

| Area | Requirements | Phases |
| --- | --- | --- |
| Navigation on narrow windows | NAV-1..8 | 25 |
| Non-functional | NFR-19, NFR-20 (plus earlier NFRs) | 25 |
