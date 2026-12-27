import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import type { IndexerSnapshot, JournalIndexer } from './journalIndexer';

const JournalIndexerContext = createContext<JournalIndexer | null>(null);

/** Provides the app's one search index builder (V1.4.1 design §4.3). */
export function JournalIndexerProvider({
  indexer,
  children,
}: {
  indexer: JournalIndexer;
  children: ReactNode;
}) {
  return <JournalIndexerContext.Provider value={indexer}>{children}</JournalIndexerContext.Provider>;
}

export function useJournalIndexer(): JournalIndexer {
  const indexer = useContext(JournalIndexerContext);
  if (!indexer) throw new Error('useJournalIndexer() used outside <JournalIndexerProvider>');
  return indexer;
}

/** The index's progress (SEM-3); re-renders as it changes. */
export function useIndexerSnapshot(): IndexerSnapshot {
  const indexer = useJournalIndexer();
  return useSyncExternalStore(indexer.subscribe, indexer.getSnapshot);
}
