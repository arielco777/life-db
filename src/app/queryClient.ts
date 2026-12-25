import { QueryClient } from '@tanstack/react-query';

/**
 * The app's query client; tests use the same one (tests/render.tsx).
 *
 * - Data changes only through this app, so nothing goes stale on its own.
 * - `networkMode: 'always'` (SAVE-6): Life DB is local (NFR-2), so no read or write waits
 *   for the system to report a network. With the default, an offline event paused every
 *   write, and every write queued behind it (SAVE-2).
 */
export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: Infinity, refetchOnWindowFocus: false, retry: false, networkMode: 'always' },
      mutations: { retry: false, networkMode: 'always' },
    },
  });
}
