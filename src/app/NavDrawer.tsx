import { useEffect, useRef } from 'react';
import { NavContents } from './Navigation';
import { trapFocus } from '@/ui/trapFocus';

export const DRAWER_ID = 'nav-drawer';

/**
 * The navigation drawer on narrow windows (V1.7 design §2.3, NAV-3..6, NAV-8). Always
 * mounted there, so it can slide both ways; while closed it is inert and hidden from
 * assistive technology. `onClose(true)` asks for focus to go back to the menu button.
 */
export function NavDrawer({ open, onClose }: { open: boolean; onClose(returnFocus: boolean): void }) {
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    // NAV-8: focus starts on the current section's link.
    const nav = navRef.current;
    const target =
      nav?.querySelector<HTMLElement>('a[aria-current="page"]') ?? nav?.querySelector<HTMLElement>('a[href]');
    target?.focus();
  }, [open]);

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
        <NavContents onNavigate={() => onClose(false)} />
      </nav>
    </>
  );
}
