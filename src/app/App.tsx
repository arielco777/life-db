import { useEffect } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ErrorBoundary } from './ErrorBoundary';
import { SHOW_DEBUG } from './features';
import { AnalyticsPage } from '@/features/analytics/AnalyticsPage';
import { DebugPage } from '@/features/debug/DebugPage';
import { DayRoute } from '@/features/day/DayPage';
import { DutiesPage } from '@/features/duties/DutiesPage';
import { useDutiesLeft } from '@/features/duties/hooks';
import { EventRoutes } from '@/features/events/EventPages';
import { GoalRoutes } from '@/features/goals/GoalPages';
import { HabitRoutes } from '@/features/habits/HabitPages';
import { JournalRoutes } from '@/features/journal/JournalPages';
import { lockNow, useLockKind } from '@/features/lock/AppLockSection';
import { MonthRoute } from '@/features/month/MonthPage';
import { FirstRunGate } from '@/features/onboarding/FirstRun';
import { SearchPage } from '@/features/search/SearchPage';
import { SearchPaletteHost } from '@/features/search/SearchPalette';
import { useApplyTheme, useSettings } from '@/features/settings/hooks';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { UpdateNotice } from '@/features/updates/UpdateNotice';
import { usePlatform } from '@/platform/PlatformProvider';
import { useToast } from '@/ui/Toast';

interface NavItem {
  to: string;
  label: string;
  icon: string;
}

const NAV: NavItem[] = [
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

export function App() {
  useApplyTheme();
  return (
    <FirstRunGate>
      <Shell />
    </FirstRunGate>
  );
}

/** DUTY-12: how many duties are left today (and in yesterday's open day), on the Duties link. */
function DutiesBadge() {
  const { count } = useDutiesLeft();
  if (count === 0) return null;
  return (
    <span className="nav-badge">
      <span aria-hidden>{count}</span>
      <span className="sr-only">, {count === 1 ? '1 duty left' : `${count} duties left`}</span>
    </span>
  );
}

/** LOCK-7: a Lock button and Ctrl/Cmd+Shift+L, while the app lock is on. */
function LockButton() {
  const platform = usePlatform();
  const toast = useToast();
  const on = !!useLockKind();
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        void lockNow(platform).catch((err: unknown) => toast.error(err));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on, platform, toast]);
  if (!on) return null;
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

function Shell() {
  const name = useSettings()['profile.display_name'];
  // One boundary per screen: navigating away from a crashed screen recovers.
  const screen = useLocation().pathname.split('/')[1];
  return (
    <div className="shell">
      <nav className="nav" aria-label="Main">
        <div className="nav-brand">
          Life DB
          {name && <span className="nav-name">{name}</span>}
        </div>
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} className="nav-link">
            <span className="nav-icon" aria-hidden>
              {n.icon}
            </span>
            <span className="nav-label">{n.label}</span>
            {n.to === '/duties' && <DutiesBadge />}
          </NavLink>
        ))}
        {SHOW_DEBUG && (
          <NavLink to="/debug" className="nav-link nav-debug">
            <span className="nav-icon" aria-hidden>
              ⚑
            </span>
            <span className="nav-label">Debug</span>
          </NavLink>
        )}
        <LockButton />
      </nav>
      <main className="page">
        <UpdateNotice />
        <ErrorBoundary key={screen}>
          <Routes>
            <Route path="/" element={<Navigate to="/day" replace />} />
            <Route path="/day/:date?" element={<DayRoute />} />
            <Route path="/month/:ym?" element={<MonthRoute />} />
            <Route path="/duties" element={<DutiesPage />} />
            <Route path="/habits/*" element={<HabitRoutes />} />
            <Route path="/journal/*" element={<JournalRoutes />} />
            <Route path="/settings/*" element={<SettingsPage />} />
            <Route path="/goals/*" element={<GoalRoutes />} />
            <Route path="/events/*" element={<EventRoutes />} />
            <Route path="/analytics" element={<AnalyticsPage />} />
            <Route path="/search" element={<SearchPage />} />
            {SHOW_DEBUG && <Route path="/debug" element={<DebugPage />} />}
            <Route path="*" element={<Navigate to="/day" replace />} />
          </Routes>
        </ErrorBoundary>
      </main>
      <SearchPaletteHost />
    </div>
  );
}
