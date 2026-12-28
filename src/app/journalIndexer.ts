import type { QueryClient } from '@tanstack/react-query';
import { onAppClose } from './closeGuard';
import { onJournalChanged } from './journalChanges';
import type { Repositories } from '@/domain/repositories';
import type { Settings } from '@/domain/types';
import { searchModelState } from '@/features/ask/aiState';
import { aiKeys } from '@/features/ask/keys';
import {
  dropIndex,
  indexBatch,
  indexCount,
  prepareIndex,
  type IndexModel,
} from '@/features/ask/companionJournal';
import { embedModelInfo } from '@/features/ask/models';
import { settingsKeys } from '@/features/settings/hooks';
import { AiError, type AiService } from '@/platform/PlatformService';

/** Why indexing isn't running (SEM-3), in the order they're told. */
export type IndexPause =
  | 'companion_off'
  | 'journal_access_off'
  | 'no_search_model'
  | 'program_not_running'
  | 'needs_key'
  | 'program_loading'
  | 'search_model_missing';

/** Those that end when the program is started, given its key, or done loading. */
const WAITS_ON_PROGRAM: ReadonlySet<IndexPause | undefined> = new Set<IndexPause>([
  'program_not_running',
  'needs_key',
  'program_loading',
  'search_model_missing',
]);

export interface IndexerSnapshot {
  state: 'paused' | 'indexing' | 'ready' | 'failed';
  /** Set when paused. */
  reason?: IndexPause;
  /** Indexable entries (live, not kept from the companion) indexed and current. */
  ready: number;
  /** Indexable entries; 0 means there's nothing to index. */
  total: number;
  /** When failed: what went wrong, short, never journal text. It tries again by itself. */
  error?: string;
}

export interface JournalIndexer {
  subscribe(listener: () => void): () => void;
  /** The same object until something changes. */
  getSnapshot(): IndexerSnapshot;
  /** Clear search index (SEM-4): deletes everything at once, then rebuilds if it may run. */
  clear(): Promise<void>;
  /** Starts watching settings and the journal, and indexing when it may. */
  start(): void;
  /** Stops for good: nothing more is sent or written. */
  close(): void;
  /** Resolves once no check or batch is running (timers may be waiting). For tests. */
  whenIdle(): Promise<void>;
}

export interface IndexerTiming {
  /** Entries per batch. */
  batch: number;
  /** Pause between batches, so typing and scrolling stay smooth (NFR-56). */
  gapMs: number;
  /** After the last journal change, how long until it looks again (SEM-3). */
  wakeMs: number;
  /** Paused for Ollama or a missing model, or after a failure: when to try again. */
  retryMs: number;
}

export const INDEXER_TIMING: IndexerTiming = { batch: 8, gapMs: 250, wakeMs: 30_000, retryMs: 5 * 60_000 };

export interface JournalIndexerDeps {
  repos: Pick<Repositories, 'journal' | 'journalChunks' | 'settings'>;
  ai: Pick<AiService, 'status' | 'embed'>;
  queryClient: QueryClient;
  timing?: IndexerTiming;
}

/** Waits `ms`, then for the browser to be idle where it can say (only WebView2 can). */
function later(ms: number, fn: () => void): () => void {
  let idle: number | undefined;
  const t = setTimeout(() => {
    if (typeof requestIdleCallback === 'function') idle = requestIdleCallback(fn, { timeout: 1000 });
    else fn();
  }, ms);
  return () => {
    clearTimeout(t);
    if (idle !== undefined) cancelIdleCallback(idle);
  };
}

const short = (e: unknown) =>
  e instanceof AiError ? e.message : 'Something went wrong while building the search index.';

/**
 * The background indexer for search by meaning (V1.4.1 design §4.3). One per open database,
 * beside the ask runner. It holds no journal data: `companionJournal` reads and indexes, and
 * this decides when. It runs only while the companion is on, journal access is on, and the
 * chosen search model is ready in Ollama (SEM-2); journal access off deletes the index at once.
 */
export function createJournalIndexer({
  repos,
  ai,
  queryClient,
  timing = INDEXER_TIMING,
}: JournalIndexerDeps): JournalIndexer {
  let snapshot: IndexerSnapshot = { state: 'paused', reason: 'companion_off', ready: 0, total: 0 };
  const listeners = new Set<() => void>();
  let started = false;
  let closed = false;
  /** The model the index was last prepared for; null after the index was dropped. */
  let prepared: IndexModel | null = null;
  /** The running loop's model, if one runs. */
  let running: IndexModel | null = null;
  let controller: AbortController | null = null;
  let cancelNext: (() => void) | null = null;
  let cancelWake: (() => void) | null = null;
  let checking: Promise<void> | null = null;
  let checkAgain = false;
  const stops: (() => void)[] = [];
  let busy = 0;
  const idleWaiters: (() => void)[] = [];
  /** Counts work in flight, for `whenIdle`. */
  const tracked = async <T>(work: () => Promise<T>): Promise<T> => {
    busy++;
    try {
      return await work();
    } finally {
      if (--busy === 0) for (const w of idleWaiters.splice(0)) w();
    }
  };

  const publish = (next: IndexerSnapshot) => {
    const same = (Object.keys(next) as (keyof IndexerSnapshot)[]).every((k) => next[k] === snapshot[k]);
    if (same && Object.keys(next).length === Object.keys(snapshot).length) return;
    snapshot = next;
    for (const l of [...listeners]) l();
  };

  const stopLoop = () => {
    controller?.abort();
    controller = null;
    cancelNext?.();
    cancelNext = null;
    running = null;
  };

  const waitingOnProgram = () =>
    snapshot.state === 'failed' || (snapshot.state === 'paused' && WAITS_ON_PROGRAM.has(snapshot.reason));

  const retryLater = (ms = timing.retryMs) => {
    cancelNext?.();
    cancelNext = later(ms, () => void check());
  };

  const paused = async (reason: IndexPause, model: string) => {
    stopLoop();
    const { ready, total } = await indexCount(repos, model);
    if (!closed) publish({ state: 'paused', reason, ready, total });
  };

  /** One batch, then the next after a gap, until nothing is pending. */
  const step = (m: IndexModel, settings: Settings) => tracked(() => runStep(m, settings));
  const runStep = async (m: IndexModel, settings: Settings) => {
    if (closed || running !== m) return;
    const signal = (controller = new AbortController()).signal;
    try {
      const looked = await indexBatch(repos, ai, settings, m, { limit: timing.batch, signal });
      if (closed || running !== m) return;
      const { ready, total } = await indexCount(repos, m.model);
      if (closed || running !== m) return;
      // Nothing was pending, or this batch finished the rest.
      if (looked === 0 || ready >= total) {
        running = null;
        publish({ state: 'ready', ready, total });
        return;
      }
      publish({ state: 'indexing', ready, total });
      cancelNext = later(timing.gapMs, () => void step(m, settings));
    } catch (e) {
      if (signal.aborted || closed || running !== m) return;
      running = null;
      const { ready, total } = await indexCount(repos, m.model).catch(() => snapshot);
      if (closed) return;
      publish({ state: 'failed', ready, total, error: short(e) });
      retryLater();
    }
  };

  /** Looks at settings and Ollama, and starts, keeps or pauses indexing. */
  const decide = async () => {
    const settings = await repos.settings.getAll();
    const chosen = settings['ai.embed_model'];
    if (!settings['ai.journal_access']) {
      // SEM-4: the index goes at once, whatever else is the case.
      stopLoop();
      await dropIndex(repos);
      prepared = null;
      return paused(settings['ai.enabled'] ? 'journal_access_off' : 'companion_off', chosen);
    }
    if (!settings['ai.enabled']) return paused('companion_off', chosen);
    if (!chosen) return paused('no_search_model', chosen);
    const status = await ai.status().catch(() => null);
    if (closed) return;
    if (!status?.running) {
      await paused('program_not_running', chosen);
      return retryLater();
    }
    // Neither lists its models, which doesn't mean that the search model is gone (AI-22).
    if (status.needsKey) {
      await paused('needs_key', chosen);
      return retryLater();
    }
    if (status.loading) {
      await paused('program_loading', chosen);
      // Soon over, so not the long wait.
      return retryLater(timing.wakeMs);
    }
    const found = searchModelState(status, chosen);
    if (found.kind !== 'ready') {
      await paused('search_model_missing', chosen);
      return retryLater();
    }
    // No digest means unknown, not changed (V1.4.2, SEM-3): then the last known one still stands.
    const before = prepared?.model === found.model ? prepared.digest : '';
    const m: IndexModel = {
      model: found.model,
      digest: found.digest || before,
      documentPrefix: embedModelInfo(found.model).documentPrefix,
    };
    const sameModel = (a: IndexModel | null) => a?.model === m.model && a.digest === m.digest;
    if (sameModel(running)) return; // already on it
    stopLoop();
    // A new model, or this one was replaced under the same name: vectors aren't comparable, so start over (SEM-3).
    if (!sameModel(prepared)) {
      await prepareIndex(repos, m);
      prepared = m;
    }
    if (closed) return;
    running = m;
    await step(m, settings);
  };

  /** Runs `decide`, one at a time; a call while one runs makes it run once more after. */
  const check = (): Promise<void> => {
    if (closed) return Promise.resolve();
    if (checking) {
      checkAgain = true;
      return checking;
    }
    checking = tracked(async () => {
      try {
        do {
          checkAgain = false;
          await decide().catch(() => {
            if (!closed) publish({ ...snapshot, state: 'failed', error: short(null) });
            retryLater();
          });
        } while (checkAgain && !closed);
      } finally {
        checking = null;
      }
    });
    return checking;
  };

  const wake = () => {
    cancelWake?.();
    cancelWake = later(timing.wakeMs, () => {
      cancelWake = null;
      // Nothing to restart while a batch loop runs: it reaches the edited entry by itself.
      if (!running) void check();
    });
  };

  const close = () => {
    if (closed) return;
    closed = true;
    stopLoop();
    cancelWake?.();
    for (const stop of stops.splice(0)) stop();
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    async clear() {
      stopLoop();
      // Rejects if deleting fails, so Settings can say so.
      await dropIndex(repos);
      prepared = null;
      void check();
    },
    start() {
      if (started || closed) return;
      started = true;
      // Settings changed (any of them: the AI ones decide): look again at once.
      stops.push(
        queryClient.getQueryCache().subscribe((event) => {
          if (event.type !== 'updated' || event.action.type !== 'success') return;
          const key = event.query.queryKey;
          if (key[0] === settingsKeys.all[0]) void check();
          // Ollama was asked again (Check again, a page opening): if waiting on it, look now
          // rather than at the next retry.
          else if (key[0] === aiKeys.status[0] && key[1] === aiKeys.status[1] && waitingOnProgram())
            void check();
        }),
      );
      stops.push(onJournalChanged(wake));
      stops.push(onAppClose(async () => close()));
      void check();
    },
    close,
    whenIdle: () => (busy === 0 ? Promise.resolve() : new Promise<void>((r) => idleWaiters.push(r))),
  };
}
