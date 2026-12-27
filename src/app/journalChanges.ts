/**
 * "The journal changed": said after an entry is saved or an import, heard by the search index
 * (V1.4.1 design §4.3), which looks again 30 seconds after the last change (SEM-3). Carries
 * nothing: listeners read what they need from the repositories.
 */
const listeners = new Set<() => void>();

export function onJournalChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function journalChanged(): void {
  for (const listener of [...listeners]) listener();
}
