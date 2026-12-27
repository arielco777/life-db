import { useQueryClient, type Mutation, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { onAppClose } from './closeGuard';
import { DUTY_CHECK_WRITES } from '@/features/duties/hooks';
import { ENTRY_WRITES } from '@/features/habits/entryHooks';
import { MONEY_WRITES } from '@/features/money/hooks';

const QUEUES: readonly string[] = [ENTRY_WRITES.id, DUTY_CHECK_WRITES.id, MONEY_WRITES.id];
const queued = (m: Pick<Mutation, 'options'>) => QUEUES.includes(m.options.scope?.id ?? '');

/**
 * Resolves once no habit entry, duty check or money write is waiting or running (SAVE-1): `true`
 * when they all saved, `false` when one of them failed meanwhile.
 */
export function waitForQueuedWrites(qc: QueryClient): Promise<boolean> {
  const cache = qc.getMutationCache();
  return new Promise((resolve) => {
    let failed = false;
    const idle = () => !cache.getAll().some((m) => queued(m) && m.state.status === 'pending');
    if (idle()) return resolve(true);
    const off = cache.subscribe((event) => {
      if (event.type !== 'updated' || !queued(event.mutation)) return;
      if (event.mutation.state.status === 'error') failed = true;
      if (idle()) {
        off();
        resolve(!failed);
      }
    });
  });
}

/** Closing the window and Lock now wait for queued writes first (SAVE-1). Used once, at the app root. */
export function useQueuedWritesFlusher() {
  const qc = useQueryClient();
  useEffect(() => onAppClose(() => waitForQueuedWrites(qc)), [qc]);
}
