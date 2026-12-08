import { createContext, useContext } from 'react';

/**
 * Lets global shortcuts close the navigation drawer before they act (NAV-8): Lock
 * (Ctrl/Cmd+Shift+L). Does nothing outside the app shell.
 */
export const DrawerContext = createContext<{ close(): void }>({ close: () => {} });

export const useCloseDrawer = () => useContext(DrawerContext).close;
