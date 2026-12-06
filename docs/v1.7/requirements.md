# Life DB V1.7 — Requirements

> Builds on: [V1 requirements](../v1/requirements.md) · [V1.6 requirements](../v1.6/requirements.md)
> Companion docs: [`design.md`](./design.md) · [`tasks.md`](./tasks.md)

## 1. Purpose

On narrow windows (under 768 px), the navigation is a bar along the bottom of the window. It held 9 links in V1. With Duties it holds 10, plus Lock when the app lock is on, so it no longer fits and scrolls sideways: some pages can't be seen without scrolling the bar, and each link is cramped.

V1.7 replaces the bottom bar with a **navigation drawer**: a panel that slides in from the left when the user opens it and is hidden the rest of the time. Wide windows keep the sidebar exactly as it is.

## 2. Scope

### In scope (V1.7)

| Area | Requirements |
| --- | --- |
| Navigation on narrow windows | NAV-1..8 |
| Updated earlier requirements | V1 design §7 navigation (see §5) |

### Out of scope (V1.7)

| Item | Status |
| --- | --- |
| Opening the drawer with a swipe from the left edge | Later, with mobile (no touch platform ships yet) |
| Changes to the wide-window sidebar | Not planned |
| Reordering or hiding navigation links | Later, to be decided |

## 3. Glossary

| Term | Meaning |
| --- | --- |
| **Narrow window** | A window under 768 px wide, where the bottom bar is today |
| **Top bar** | The slim bar across the top of a narrow window, holding the menu button |
| **Drawer** | The navigation panel that slides in from the left over the page |

## 4. Functional requirements

### 4.1 Navigation (NAV)

**NAV-1 No bottom bar.** On narrow windows the bottom navigation bar SHALL be removed. The page uses the full height below the top bar.

**NAV-2 Top bar.** On narrow windows, a top bar SHALL show a menu button (☰) and the name of the current section ("Today", "Duties", "Settings"…). It stays in place while the page scrolls.

**NAV-3 Hidden by default.** The drawer is closed when the app starts and after every navigation. It opens only when the user presses the menu button.

**NAV-4 Drawer.** When open, the drawer SHALL:
- slide in from the left and cover **three quarters** of the window's width, up to at most 360 px;
- hold everything the wide sidebar holds, in the same order: the app name and display name, every navigation link with its icon and label, the Duties badge (DUTY-12), Debug (in development builds) and Lock (LOCK-7);
- mark the current section, as the sidebar does;
- dim the part of the page it doesn't cover.

**NAV-5 Closing.** The drawer SHALL close when the user:
- clicks or taps anywhere outside it (on the dimmed page);
- presses Escape;
- presses the menu button again, or the close button (✕) at the top of the drawer;
- chooses a link. The new page opens and the drawer closes.

It also closes, without animation, when the window grows past 767 px, where the sidebar takes over.

**NAV-6 The page stays put.** While the drawer is open, the page behind it can't be scrolled or clicked. Closing the drawer leaves the page where it was, at the same scroll position.

**NAV-7 Badge on the menu button.** WHEN duties are left (DUTY-12) THEN the menu button SHALL show the same count, so it can be seen without opening the drawer. Its label for assistive technology says it ("Menu, 3 duties left").

**NAV-8 Keyboard and assistive technology.**
- The menu button says whether the drawer is open (`aria-expanded`).
- Opening the drawer moves focus to the current section's link. Tab and Shift-Tab stay inside the drawer while it is open.
- Closing returns focus to the menu button, except when a link was chosen: focus then goes to the new page, as it does today.
- The drawer is announced as the main navigation.
- Global shortcuts keep working: `Ctrl/Cmd+K` (search) and `Ctrl/Cmd+Shift+L` (lock) close the drawer first.

## 5. Changes to earlier requirements

- **V1 design §7, Navigation** becomes: *Left sidebar on desktop. Below 768 px, a top bar with a menu button opens the same navigation as a drawer (V1.7).*
- **NFR-8 Responsiveness** is unchanged: the drawer layout works from 360 px up.

## 6. Non-functional requirements

All earlier NFRs still apply. In addition:

- **NFR-19 Drawer motion.** The drawer opens and closes in about 200 ms. With *reduce motion* set in the operating system, it appears and disappears with no slide.
- **NFR-20 Touch targets.** On narrow windows, the menu button and every link in the drawer are at least 44 × 44 px.
