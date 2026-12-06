import { useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import { SHOW_DEBUG } from './features';
import { useDutiesLeft } from '@/features/duties/hooks';
import { lockNow, useLockKind } from '@/features/lock/AppLockSection';
import { useSettings } from '@/features/settings/hooks';
import { usePlatform } from '@/platform/PlatformProvider';
import { useToast } from '@/ui/Toast';

interface NavItem {
  to: string;
  label: string;
  icon: string;
}

export const NAV: NavItem[] = [
  { to: '/day', label: 'Today', icon: '◉' },
  { to: '/month', label: 'Month', icon: '▦' },
  { to: '/duties', label: 'Duties', icon: '☑' },
  { to: '/habits', label: 'Habits', icon: '✓' },
  { to: '/journal', label: 'Journal', icon: '✎' },
  { to: '/goals', label: 'Goals', icon: '◎' },
  { to: '/events', label: 'Events', icon: '✦' },
  { to: '/analytics', label: 'Analytics', icon: '∿' },
  { to: '/search', label: 'Search', icon: '⌕' },
  { to: '/settings', label: 'Settings', icon: '⚙' },
];

/** The current section's name for the top bar (NAV-2): `/habits/123` → "Habits". */
export function sectionName(pathname: string): string {
  const item = NAV.find((n) => pathname === n.to || pathname.startsWith(`${n.to}/`));
  if (item) return item.label;
  return SHOW_DEBUG && pathname.startsWith('/debug') ? 'Debug' : 'Life DB';
}

/** DUTY-12, NAV-7: how many duties are left today (and in yesterday's open day). */
export function DutiesBadge() {
  const { count } = useDutiesLeft();
  if (count === 0) return null;
  return (
    <span className="nav-badge">
      <span aria-hidden>{count}</span>
      <span className="sr-only">, {count === 1 ? '1 duty left' : `${count} duties left`}</span>
    </span>
  );
}

/**
 * LOCK-7: Ctrl/Cmd+Shift+L locks while the app lock is on. Registered once by the shell, so
 * it works whether the navigation is showing or not; `before` runs first (closes the drawer).
 */
export function useLockShortcut(before: () => void) {
  const platform = usePlatform();
  const toast = useToast();
  const on = !!useLockKind();
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        before();
        void lockNow(platform).catch((err: unknown) => toast.error(err));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on, platform, toast, before]);
}

/** LOCK-7: the Lock button, while the app lock is on. */
function LockButton() {
  const platform = usePlatform();
  const toast = useToast();
  if (!useLockKind()) return null;
  return (
    <button
      type="button"
      className="nav-link nav-lock"
      aria-keyshortcuts="Control+Shift+L Meta+Shift+L"
      onClick={() => void lockNow(platform).catch((err: unknown) => toast.error(err))}
    >
      <span className="nav-icon" aria-hidden>
        🔒
      </span>
      <span className="nav-label">Lock</span>
    </button>
  );
}

/**
 * Everything in the navigation (NAV-4): the app and display name, the links with the Duties
 * badge, Debug in development builds, and Lock. Rendered in one place at a time: the
 * sidebar on wide windows, the drawer on narrow ones (V1.7 design §2.1).
 */
export function NavContents({ onNavigate }: { onNavigate?: () => void }) {
  const name = useSettings()['profile.display_name'];
  return (
    <>
      <div className="nav-brand">
        Life DB
        {name && <span className="nav-name">{name}</span>}
      </div>
      {NAV.map((n) => (
        <NavLink key={n.to} to={n.to} className="nav-link" onClick={onNavigate}>
          <span className="nav-icon" aria-hidden>
            {n.icon}
          </span>
          <span className="nav-label">{n.label}</span>
          {n.to === '/duties' && <DutiesBadge />}
        </NavLink>
      ))}
      {SHOW_DEBUG && (
        <NavLink to="/debug" className="nav-link nav-debug" onClick={onNavigate}>
          <span className="nav-icon" aria-hidden>
            ⚑
          </span>
          <span className="nav-label">Debug</span>
        </NavLink>
      )}
      <LockButton />
    </>
  );
}
