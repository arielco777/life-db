import { useCallback, useSyncExternalStore } from 'react';

/**
 * Whether a CSS media query matches, updated live as the window changes (V1.7 design §2.1).
 * False where `matchMedia` doesn't exist (tests that don't mock it).
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window.matchMedia !== 'function') return () => {};
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () =>
    typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false,
  );
}
