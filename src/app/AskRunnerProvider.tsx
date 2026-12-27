import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import type { AskRun, AskRunner } from './askRunner';

const AskRunnerContext = createContext<AskRunner | null>(null);

/** Provides the app's one ask runner (design §4.7). */
export function AskRunnerProvider({ runner, children }: { runner: AskRunner; children: ReactNode }) {
  return <AskRunnerContext.Provider value={runner}>{children}</AskRunnerContext.Provider>;
}

export function useAskRunner(): AskRunner {
  const runner = useContext(AskRunnerContext);
  if (!runner) throw new Error('useAskRunner() used outside <AskRunnerProvider>');
  return runner;
}

/** The run in progress, or null; re-renders as it streams. */
export function useAskRun(): AskRun | null {
  const runner = useAskRunner();
  return useSyncExternalStore(runner.subscribe, () => runner.getSnapshot().run);
}
