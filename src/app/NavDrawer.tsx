import { useEffect, useRef } from 'react';
import { NavContents } from './Navigation';
import { trapFocus } from '@/ui/trapFocus';

export const DRAWER_ID = 'nav-drawer';

/**
 * The navigation drawer on narrow windows (V1.7 design §2.3, NAV-3..6, NAV-8). Always
 * mounted there, so it can slide both ways; while closed it is inert and hidden from
 * assistive technology. `onClose(true)` asks for focus to go back to the menu button.
 */
export function NavDrawer({
  open,
  focus,
  onClose,
}: {
  open: boolean;
  /** Where focus starts: the current section's link, or the search box (Ctrl/Cmd+K, SRCH-6). */
  focus: 'link' | 'search';
  onClose(returnFocus: boolean): void;
}) {
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    // NAV-8: focus starts on the current section's link, or on the search box.
    const nav = navRef.current;
    const target =
      focus === 'search'
        ? nav?.querySelector<HTMLElement>('input[role="combobox"]')
        : (nav?.querySelector<HTMLElement>('a[aria-current="page"]') ??
          nav?.querySelector<HTMLElement>('a[href]'));
    target?.focus();
  }, [open, focus]);

  return (
    <>
      <div
        className="drawer-backdrop"
        data-state={open ? 'open' : 'closed'}
        aria-hidden
        onMouseDown={() => open && onClose(true)}
      />
      <nav
        ref={navRef}
        id={DRAWER_ID}
        aria-label="Main"
        className="nav drawer"
        data-state={open ? 'open' : 'closed'}
        inert={!open}
        aria-hidden={!open}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose(true);
          } else trapFocus(e);
        }}
      >
        <button
          type="button"
          className="icon drawer-close"
          aria-label="Close menu"
          onClick={() => onClose(true)}
        >
          ✕
        </button>
        <NavContents variant="drawer" onNavigate={() => onClose(false)} />
      </nav>
    </>
  );
}
