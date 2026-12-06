# Life DB V1.7 — Design

> Requirements: [`requirements.md`](./requirements.md) · Tasks: [`tasks.md`](./tasks.md)
> Builds on: [V1 design](../v1/design.md). References like "V1 §7" point there.

## 1. Overview

V1.7 changes only the app shell (`src/app/App.tsx`, `src/ui/app.css`). No data, migration, export format or Rust change.

```text
wide (≥ 768 px), unchanged          narrow (< 768 px), closed      narrow, open
┌────────┬─────────────────┐        ┌─────────────────────┐        ┌──────────────┬──────┐
│Life DB │                 │        │ ☰³  Today           │        │ Life DB    ✕ │░░░░░░│
│◉ Today │   page          │        ├─────────────────────┤        │ (your name)  │░░░░░░│
│▦ Month │                 │        │                     │        │◉ Today       │░page░│
│☑ Duties│                 │        │   page (full height)│        │▦ Month       │░dim░░│
│…       │                 │        │                     │        │☑ Duties    3 │░░░░░░│
└────────┴─────────────────┘        └─────────────────────┘        │…             │░░░░░░│
                                                                   └──────────────┴──────┘
                                                                    ← 75%, ≤ 360 px →
```

## 2. Structure

### 2.1 One navigation, two places

The links move out of `Shell` into a `<NavContents />` component: brand, `NAV` links with the Duties badge, Debug and Lock. It renders in exactly one place at a time:

- **Wide:** inside the sidebar `<nav aria-label="Main">`, as today.
- **Narrow:** inside the drawer.

A `useMediaQuery('(max-width: 767px)')` hook (new, in `src/ui/`) picks the place. It listens to `matchMedia` changes, so resizing switches live. Rendering the links once (rather than both, hidden with CSS) keeps a single tab order and one landmark for screen readers, and avoids two `LockButton` instances each registering the `Ctrl/Cmd+Shift+L` listener.

The lock shortcut listener moves out of `LockButton` into `Shell`, so it works with the drawer closed (when `LockButton` isn't rendered).

### 2.2 Shell layout

```text
narrow:  .shell  grid-template-rows: auto 1fr
           ├─ <header class="topbar">  ☰ button · section name
           └─ <main class="page">      scrolls (unchanged)
         <NavDrawer open={…}>          fixed, over both, only while open
```

- **Section name** (NAV-2): the label of the `NAV` item whose `to` is a prefix of the current path, so `/habits/123` shows "Habits". `/` and unknown paths show "Life DB".
- The top bar is outside `.page`, so it never scrolls away.
- The bottom-bar rules in the `@media (max-width: 767px)` block of `app.css` are deleted.

### 2.3 `NavDrawer` (`src/app/NavDrawer.tsx`)

```tsx
<div className="drawer-backdrop" onMouseDown={closeIfBackdrop}>
  <nav id="nav-drawer" aria-label="Main" className="drawer" onKeyDown={trapAndEscape}>
    <button className="drawer-close" aria-label="Close menu">✕</button>
    <NavContents onNavigate={close} />
  </nav>
</div>
```

- **Same pattern as `ConfirmDialog`:** a backdrop `div` whose own `mousedown` closes it (NAV-5), Escape closes, and Tab wraps inside. The focus-trap code moves into a shared `trapFocus(event)` helper in `src/ui/`, used by both, so the two can't drift.
- **Not a `<dialog>`:** it is navigation, not a dialog. It keeps the `nav` landmark (NAV-8), and the menu button carries `aria-expanded` and `aria-controls="nav-drawer"`.
- **Page behind** (NAV-6): while open, `<main>` and the top bar get the `inert` attribute, which blocks clicks, focus and screen-reader access in one step. The page's scroll position is untouched because the drawer is `position: fixed` and `.page` keeps its own scroll container.
- **Focus** (NAV-8): on open, focus goes to the active link (or the first link). On close by Escape, ✕, the menu button or the backdrop, focus returns to the menu button. On close by choosing a link, focus is left to the route change.
- **Closing on navigation:** `NavContents` calls `onNavigate` from each link's `onClick`. A `useEffect` on `location.pathname` also closes it, which covers navigation from elsewhere (search palette, keyboard shortcuts).
- **Resize past 767 px:** the media query flips, the drawer unmounts and the sidebar renders. The open state resets to closed.
- **Shortcuts:** the search palette (`Ctrl/Cmd+K`) and lock (`Ctrl/Cmd+Shift+L`) handlers call `closeDrawer()` first, from a small context provided by `Shell`.

### 2.4 Styles

```css
.drawer-backdrop { position: fixed; inset: 0; background: var(--scrim); z-index: var(--z-drawer); }
.drawer {
  position: fixed; inset: 0 auto 0 0;
  width: min(75vw, 360px);
  overflow-y: auto;
  background: var(--paper-raised);
  border-right: 1px solid var(--border);
  transform: translateX(-100%);
  transition: transform 200ms ease-out;
}
.drawer[data-state='open'] { transform: none; }
@media (prefers-reduced-motion: reduce) { .drawer { transition: none; } }
```

- The drawer is mounted closed and set to `open` on the next frame, so the slide plays. Closing plays it in reverse, then unmounts on `transitionend` (or at once with reduced motion).
- `--scrim` and `--z-drawer` are new tokens in `tokens.css`, with a scrim that keeps WCAG contrast for the drawer in both themes.
- Links in the drawer use the sidebar's `.nav-link` styles with a minimum height of 44 px (NFR-20). The menu button is 44 × 44 px.
- **Badge on the menu button** (NAV-7): the existing `DutiesBadge` positioned on the button's corner. The button's accessible name becomes "Menu, 3 duties left".

## 3. Testing

- **Components (jsdom + axe):** with `matchMedia` mocked narrow, the top bar shows the section name; the menu button opens the drawer with `aria-expanded="true"`; focus lands on the active link; Tab wraps; Escape, ✕, the menu button and a backdrop `mousedown` each close it and return focus to the button; choosing a link navigates and closes; `main` is `inert` while open; the badge and its label on the menu button.
- **Resize:** switching the mock from narrow to wide while open renders the sidebar and no drawer.
- **Wide:** the existing shell tests pass unchanged.
- **Manual:** at 360, 500 and 767 px in both themes, with and without reduced motion, with the lock on (Lock in the drawer) and in a development build (Debug).

## 4. Open questions

1. **Width.** Three quarters, capped at 360 px, so a 767 px window doesn't get a 575 px panel of short links. Change the cap (or use two thirds) after trying it.
