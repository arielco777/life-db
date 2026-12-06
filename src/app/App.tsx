import { useCallback, useRef, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ErrorBoundary } from './ErrorBoundary';
import { SHOW_DEBUG } from './features';
import { DRAWER_ID, NavDrawer } from './NavDrawer';
import { DutiesBadge, NavContents, sectionName, useLockShortcut } from './Navigation';
import { AnalyticsPage } from '@/features/analytics/AnalyticsPage';
import { DebugPage } from '@/features/debug/DebugPage';
import { DayRoute } from '@/features/day/DayPage';
import { DutiesPage } from '@/features/duties/DutiesPage';
import { EventRoutes } from '@/features/events/EventPages';
import { GoalRoutes } from '@/features/goals/GoalPages';
import { HabitRoutes } from '@/features/habits/HabitPages';
import { JournalRoutes } from '@/features/journal/JournalPages';
import { MonthRoute } from '@/features/month/MonthPage';
import { FirstRunGate } from '@/features/onboarding/FirstRun';
import { SearchPage } from '@/features/search/SearchPage';
import { SearchPaletteHost } from '@/features/search/SearchPalette';
import { useApplyTheme } from '@/features/settings/hooks';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { UpdateNotice } from '@/features/updates/UpdateNotice';
import { DrawerContext } from '@/ui/drawer';
import { useMediaQuery } from '@/ui/useMediaQuery';

export function App() {
  useApplyTheme();
  return (
    <FirstRunGate>
      <Shell />
    </FirstRunGate>
  );
}

function Shell() {
  const { pathname } = useLocation();
  // One boundary per screen: navigating away from a crashed screen recovers.
  const screen = pathname.split('/')[1];
  const narrow = useMediaQuery('(max-width: 767px)');
  // The path the drawer was opened on: it's open only there, so any navigation closes it (NAV-3).
  const [openOn, setOpenOn] = useState<string | null>(null);
  if (!narrow && openOn !== null) setOpenOn(null); // NAV-5: the sidebar takes over
  const open = narrow && openOn === pathname;
  const menuRef = useRef<HTMLButtonElement>(null);
  const close = useCallback((returnFocus: boolean) => {
    setOpenOn(null);
    if (returnFocus) menuRef.current?.focus();
  }, []);
  const closeQuietly = useCallback(() => setOpenOn(null), []);
  useLockShortcut(closeQuietly);

  return (
    <DrawerContext.Provider value={{ close: closeQuietly }}>
      <div className={narrow ? 'shell shell-narrow' : 'shell'}>
        {narrow ? (
          <header className="topbar" inert={open}>
            <button
              ref={menuRef}
              type="button"
              className="icon menu-button"
              aria-expanded={open}
              aria-controls={DRAWER_ID}
              onClick={() => (open ? close(true) : setOpenOn(pathname))}
            >
              <span aria-hidden>☰</span>
              <span className="sr-only">Menu</span>
              <DutiesBadge />
            </button>
            <span className="topbar-title">{sectionName(pathname)}</span>
          </header>
        ) : (
          <nav className="nav" aria-label="Main">
            <NavContents />
          </nav>
        )}
        <main className="page" inert={open}>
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
        {narrow && <NavDrawer open={open} onClose={close} />}
        <SearchPaletteHost />
      </div>
    </DrawerContext.Provider>
  );
}
