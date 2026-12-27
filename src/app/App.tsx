import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ErrorBoundary } from './ErrorBoundary';
import { SHOW_DEBUG } from './features';
import { DRAWER_ID, NavDrawer } from './NavDrawer';
import { MenuBadge, NavContents, sectionName, useLockShortcut } from './Navigation';
import { AnalyticsPage } from '@/features/analytics/AnalyticsPage';
import { AskPage } from '@/features/ask/AskPage';
import { DebugPage } from '@/features/debug/DebugPage';
import { DayRoute } from '@/features/day/DayPage';
import { DutiesPage } from '@/features/duties/DutiesPage';
import { EventRoutes } from '@/features/events/EventPages';
import { GoalRoutes } from '@/features/goals/GoalPages';
import { HabitRoutes } from '@/features/habits/HabitPages';
import { JournalRoutes } from '@/features/journal/JournalPages';
import { MoneyRoutes } from '@/features/money/MoneyPage';
import { MonthRoute } from '@/features/month/MonthPage';
import { FirstRunGate } from '@/features/onboarding/FirstRun';
import { SearchProvider, useSearchState } from '@/features/search/SearchProvider';
import { useApplyTheme } from '@/features/settings/hooks';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { TimelinePage } from '@/features/timeline/TimelinePage';
import { useQueuedWritesFlusher } from './queuedWrites';
import { UpdateNotice } from '@/features/updates/UpdateNotice';
import { DrawerContext } from '@/ui/drawer';
import { useMediaQuery } from '@/ui/useMediaQuery';

export function App() {
  useApplyTheme();
  useQueuedWritesFlusher();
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

  // SRCH-6, NAV-8: Ctrl/Cmd+K (and old /search links) focus the navigation's search box,
  // opening the drawer first on narrow windows. Read from a ref so the callback stays stable.
  const boxRef = useRef<HTMLInputElement>(null);
  const [drawerFocus, setDrawerFocus] = useState<'link' | 'search'>('link');
  const latest = useRef({ narrow, open, pathname });
  useLayoutEffect(() => {
    latest.current = { narrow, open, pathname };
  });
  const focusSearch = useCallback(() => {
    const now = latest.current;
    if (!now.narrow || now.open) boxRef.current?.focus();
    else {
      setDrawerFocus('search');
      setOpenOn(now.pathname);
    }
  }, []);
  useSearchShortcut(focusSearch);

  return (
    <SearchProvider focus={focusSearch} boxRef={boxRef}>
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
                onClick={() => {
                  if (open) close(true);
                  else {
                    setDrawerFocus('link');
                    setOpenOn(pathname);
                  }
                }}
              >
                <span aria-hidden>☰</span>
                <span className="sr-only">Menu</span>
                <MenuBadge />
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
                <Route path="/money/*" element={<MoneyRoutes />} />
                <Route path="/analytics" element={<AnalyticsPage />} />
                <Route path="/timeline" element={<TimelinePage />} />
                <Route path="/ask/:id?" element={<AskPage />} />
                <Route path="/search" element={<SearchRedirect />} />
                {SHOW_DEBUG && <Route path="/debug" element={<DebugPage />} />}
                <Route path="*" element={<Navigate to="/day" replace />} />
              </Routes>
            </ErrorBoundary>
          </main>
          {narrow && <NavDrawer open={open} focus={drawerFocus} onClose={close} />}
        </div>
      </DrawerContext.Provider>
    </SearchProvider>
  );
}

/** SRCH-6: Ctrl+K (⌘K on macOS), from anywhere, even while typing. */
function useSearchShortcut(focus: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focus]);
}

/** SRCH-6: the search page is gone; its old links open Today with the search box focused. */
function SearchRedirect() {
  const { focus } = useSearchState();
  // After the redirect has landed, so a narrow window's drawer opens on Today.
  useEffect(() => void setTimeout(focus), [focus]);
  return <Navigate to="/day" replace />;
}
