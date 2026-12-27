import { useEffect, useId } from 'react';
import { NavLink } from 'react-router-dom';
import { SHOW_DEBUG } from './features';
import { useDutiesLeft } from '@/features/duties/hooks';
import { overText } from '@/features/money/budgetText';
import { useMoneyBadge } from '@/features/money/hooks';
import { lockNow, useLockKind, useLocking } from '@/features/lock/AppLockSection';
import { NavSearch } from '@/features/search/NavSearch';
import { useSearchState } from '@/features/search/SearchProvider';
import { useSettings } from '@/features/settings/hooks';
import { usePlatform } from '@/platform/PlatformProvider';
import { useIsTestCopy } from '@/platform/useIsTestCopy';
import { useToast } from '@/ui/Toast';

interface NavItem {
  to: string;
  label: string;
  icon: string;
}

const item = (to: string, label: string, icon: string): NavItem => ({ to, label, icon });

/** NAV-9: the links in groups, each with a small heading. */
export const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Days',
    items: [item('/day', 'Today', '◉'), item('/month', 'Month', '▦'), item('/duties', 'Duties', '☑')],
  },
  { label: 'Plan', items: [item('/habits', 'Habits', '✓'), item('/goals', 'Goals', '◎')] },
  { label: 'Write', items: [item('/journal', 'Journal', '✎'), item('/events', 'Events', '✦')] },
  { label: 'Money', items: [item('/money', 'Money', '$')] },
  {
    label: 'Review',
    items: [
      item('/analytics', 'Analytics', '∿'),
      item('/timeline', 'Timeline', '⋮'),
      item('/ask', 'Ask', '?'),
    ],
  },
];
/** App controls, pinned at the foot of the navigation (with Lock and, in development, Debug). */
const SETTINGS = item('/settings', 'Settings', '⚙');

export const NAV: NavItem[] = [...NAV_GROUPS.flatMap((g) => g.items), SETTINGS];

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

/** MNY-17, BUD-12: recurring items due today or earlier plus budgets over, on *Money*. */
export function MoneyBadge() {
  const { due, over } = useMoneyBadge();
  if (due + over === 0) return null;
  return (
    <span className="nav-badge">
      <span aria-hidden>{due + over}</span>
      <span className="sr-only">, {moneyParts(due, over).join(', ')}</span>
    </span>
  );
}

const dueText = (n: number) => (n === 1 ? '1 recurring item due' : `${n} recurring items due`);
/** The label's non-zero parts (BUD-12). */
const moneyParts = (due: number, over: number) => [
  ...(due > 0 ? [dueText(due)] : []),
  ...(over > 0 ? [overText(over)] : []),
];

/**
 * NAV-7: the menu button's badge, duties left plus recurring items due plus budgets over,
 * labelled with the non-zero parts: "Menu, 3 duties left, 2 recurring items due, 1 budget over".
 */
export function MenuBadge() {
  const duties = useDutiesLeft().count;
  const { due, over } = useMoneyBadge();
  if (duties + due + over === 0) return null;
  const parts = [
    ...(duties > 0 ? [duties === 1 ? '1 duty left' : `${duties} duties left`] : []),
    ...moneyParts(due, over),
  ];
  return (
    <span className="nav-badge">
      <span aria-hidden>{duties + due + over}</span>
      <span className="sr-only">, {parts.join(', ')}</span>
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
  const locking = useLocking();
  if (!useLockKind()) return null;
  return (
    <button
      type="button"
      className="nav-link nav-lock"
      aria-keyshortcuts="Control+Shift+L Meta+Shift+L"
      disabled={locking}
      onClick={() => void lockNow(platform).catch((err: unknown) => toast.error(err))}
    >
      <span className="nav-icon" aria-hidden>
        🔒
      </span>
      <span className="nav-label">{locking ? 'Locking…' : 'Lock'}</span>
    </button>
  );
}

function Link({ n, onNavigate }: { n: NavItem; onNavigate?: () => void }) {
  return (
    <NavLink to={n.to} className="nav-link" onClick={onNavigate}>
      <span className="nav-icon" aria-hidden>
        {n.icon}
      </span>
      <span className="nav-label">{n.label}</span>
      {n.to === '/duties' && <DutiesBadge />}
      {n.to === '/money' && <MoneyBadge />}
    </NavLink>
  );
}

function Group({ label, items, onNavigate }: { label: string; items: NavItem[]; onNavigate?: () => void }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="nav-group">
      <div id={id} className="nav-group-title">
        {label}
      </div>
      {items.map((n) => (
        <Link key={n.to} n={n} onNavigate={onNavigate} />
      ))}
    </div>
  );
}

/**
 * Everything in the navigation (NAV-4, NAV-9): the app and display name, the search box, the
 * grouped links with the Duties badge, then Settings, Debug in development builds, and Lock
 * at the foot. Rendered in one place at a time: the sidebar on wide windows, the drawer on
 * narrow ones (V1.7 design §2.1), the same in both (NAV-10). In the drawer, search results
 * take the links' place (SRCH-7).
 */
export function NavContents({
  variant = 'sidebar',
  onNavigate,
}: {
  variant?: 'sidebar' | 'drawer';
  onNavigate?: () => void;
}) {
  const name = useSettings()['profile.display_name'];
  const testCopy = useIsTestCopy();
  const search = useSearchState();
  const resultsInPlace = variant === 'drawer' && search.open && search.active;
  return (
    <>
      {testCopy && <p className="nav-test-copy">Test copy: separate data.</p>}
      <div className="nav-brand">
        Life DB
        {name && <span className="nav-name">{name}</span>}
      </div>
      <NavSearch variant={variant} onNavigate={onNavigate} />
      {!resultsInPlace && (
        <>
          {NAV_GROUPS.map((g) => (
            <Group key={g.label} label={g.label} items={g.items} onNavigate={onNavigate} />
          ))}
          <div className="nav-bottom">
            <Link n={SETTINGS} onNavigate={onNavigate} />
            {SHOW_DEBUG && <Link n={{ to: '/debug', label: 'Debug', icon: '⚑' }} onNavigate={onNavigate} />}
            <LockButton />
          </div>
        </>
      )}
    </>
  );
}
