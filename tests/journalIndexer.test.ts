import { fakePlatform } from './fakePlatform';
import { setup } from './helpers';
import { journalChanged } from '@/app/journalChanges';
import { createJournalIndexer, type IndexerTiming, type JournalIndexer } from '@/app/journalIndexer';
import { createQueryClient } from '@/app/queryClient';
import type { Settings } from '@/domain/types';
import { aiKeys } from '@/features/ask/keys';
import { settingsKeys } from '@/features/settings/hooks';
import { AiError } from '@/platform/PlatformService';

// The background indexer for search by meaning (V1.4.1, task 77.2; SEM-3, SEM-4, NFR-56).

const MODEL = 'mxbai-embed-large:latest';
const TIMING: IndexerTiming = { batch: 2, gapMs: 250, wakeMs: 30_000, retryMs: 60_000 };
const ON: Partial<Settings> = { 'ai.enabled': true, 'ai.journal_access': true, 'ai.embed_model': MODEL };

let open: JournalIndexer[] = [];
/** Waits until every indexer has finished what it's doing; timers move only when a test says so. */
const settle = async () => {
  await Promise.resolve();
  await Promise.all(open.map((i) => i.whenIdle()));
};

async function world(settings: Partial<Settings> = ON, entries = 3) {
  const ctx = await setup();
  const platform = fakePlatform();
  platform.aiStatus = {
    running: true,
    version: '0.13.1',
    models: [{ name: MODEL, sizeBytes: 669e6, kind: 'embedding', digest: 'd1' }],
  };
  for (const [k, v] of Object.entries(settings))
    await ctx.repos.settings.set(k as keyof Settings, v as never);
  const ids: string[] = [];
  for (let i = 0; i < entries; i++) {
    ctx.clock.advance();
    ids.push(
      (await ctx.repos.journal.create({ entryDate: '2026-08-01', title: `Entry ${i}`, body: `Body ${i}` }))
        .id,
    );
  }
  const queryClient = createQueryClient();
  const indexer = createJournalIndexer({ repos: ctx.repos, ai: platform.ai, queryClient, timing: TIMING });
  const count = () => ctx.repos.journalChunks.count(MODEL);
  /** A settings change as Settings makes it: saved, then the cached settings updated. */
  const setSetting = async <K extends keyof Settings>(key: K, value: Settings[K]) => {
    await ctx.repos.settings.set(key, value);
    queryClient.setQueryData(settingsKeys.all, await ctx.repos.settings.getAll());
    await settle();
  };
  return { ...ctx, platform, indexer, ids, count, setSetting, queryClient };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  open = [];
});
afterEach(() => {
  for (const i of open) i.close();
  vi.useRealTimers();
});
const started = async (w: Awaited<ReturnType<typeof world>>) => {
  open.push(w.indexer);
  w.indexer.start();
  await settle();
  return w;
};
const tick = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
};

describe('journal indexer (task 77.2)', () => {
  it('indexes every entry in batches with a pause between them, then is ready', async () => {
    const w = await started(await world({ ...ON }, 5));
    // First batch of 2 at once; the rest wait for the gap.
    expect(await w.count()).toEqual({ ready: 2, total: 5 });
    expect(w.indexer.getSnapshot()).toEqual({ state: 'indexing', ready: 2, total: 5 });
    await tick(249);
    expect((await w.count()).ready).toBe(2);
    await tick(1);
    expect((await w.count()).ready).toBe(4);
    await tick(250);
    await tick(250);
    expect(w.indexer.getSnapshot()).toEqual({ state: 'ready', ready: 5, total: 5 });
    // Each entry's text went to the search model once.
    expect(w.platform.aiEmbeds.flatMap((e) => e.inputs)).toHaveLength(5);
    expect(w.platform.aiEmbeds.every((e) => e.model === MODEL)).toBe(true);
  });

  it('finishes empty entries too, so progress reaches the total', async () => {
    const w = await world({ ...ON }, 0);
    await w.repos.journal.create({ entryDate: '2026-08-01', body: '' });
    await started(w);
    expect(w.indexer.getSnapshot()).toEqual({ state: 'ready', ready: 1, total: 1 });
    expect(w.platform.aiEmbeds).toEqual([]);
  });

  it('pauses, and says why, when it may not run (SEM-2)', async () => {
    const cases: [Partial<Settings>, string, () => void][] = [
      [{ ...ON, 'ai.enabled': false }, 'companion_off', () => {}],
      [{ ...ON, 'ai.journal_access': false }, 'journal_access_off', () => {}],
      [{ ...ON, 'ai.embed_model': '' }, 'no_search_model', () => {}],
    ];
    for (const [settings, reason] of cases) {
      const w = await started(await world(settings));
      expect(w.indexer.getSnapshot(), reason).toMatchObject({ state: 'paused', reason });
      expect(w.platform.aiEmbeds, reason).toEqual([]);
    }
    const down = await world();
    down.platform.aiStatus = { running: false, models: [] };
    await started(down);
    expect(down.indexer.getSnapshot()).toMatchObject({
      state: 'paused',
      reason: 'program_not_running',
      total: 3,
    });

    const missing = await world();
    missing.platform.aiStatus = { running: true, models: [] };
    await started(missing);
    expect(missing.indexer.getSnapshot()).toMatchObject({ state: 'paused', reason: 'search_model_missing' });
    // It looks again later, and starts once the model is there.
    missing.platform.aiStatus = down.platform.aiStatus = {
      running: true,
      models: [{ name: MODEL, sizeBytes: 1, kind: 'embedding', digest: 'd1' }],
    };
    await tick(60_000);
    expect(missing.indexer.getSnapshot().state).toBe('indexing');
    expect(down.indexer.getSnapshot().state).toBe('indexing');
  });

  it('looks again at once when Ollama is asked again elsewhere (Check again), if waiting on it', async () => {
    const w = await world();
    w.platform.aiStatus = { running: false, models: [] };
    await started(w);
    expect(w.indexer.getSnapshot()).toMatchObject({ state: 'paused', reason: 'program_not_running' });
    w.platform.aiStatus = {
      running: true,
      models: [{ name: MODEL, sizeBytes: 1, kind: 'embedding', digest: 'd1' }],
    };
    // What Settings' Check again does: the status query answers.
    w.queryClient.setQueryData(aiKeys.statusFor('ollama', 11434), w.platform.aiStatus);
    await settle();
    expect(w.indexer.getSnapshot()).toEqual({ state: 'indexing', ready: 2, total: 3 });
    await tick(250);
    expect(w.indexer.getSnapshot()).toEqual({ state: 'ready', ready: 3, total: 3 });
    // Once ready, another status answer changes nothing and asks nothing.
    const asked = w.platform.ai.status.mock.calls.length;
    w.queryClient.setQueryData(aiKeys.statusFor('ollama', 11434), { ...w.platform.aiStatus });
    await settle();
    expect(w.platform.ai.status.mock.calls.length).toBe(asked);
  });

  it('never asks Ollama while the companion is off, or with no search model chosen', async () => {
    await started(await world({ ...ON, 'ai.enabled': false }));
    const none = await started(await world({ ...ON, 'ai.embed_model': '' }));
    expect(none.platform.ai.status).not.toHaveBeenCalled();
  });

  it('turning journal access off deletes the index at once; on again rebuilds it (SEM-4)', async () => {
    const w = await started(await world({ ...ON }, 2));
    expect(await w.count()).toEqual({ ready: 2, total: 2 });
    await w.setSetting('ai.journal_access', false);
    expect(w.db.prepare('SELECT count(*) AS n FROM journal_chunks').get()).toEqual({ n: 0 });
    expect(w.db.prepare('SELECT count(*) AS n FROM journal_index_state').get()).toEqual({ n: 0 });
    expect(w.indexer.getSnapshot()).toMatchObject({
      state: 'paused',
      reason: 'journal_access_off',
      ready: 0,
    });
    await w.setSetting('ai.journal_access', true);
    expect(w.indexer.getSnapshot()).toEqual({ state: 'ready', ready: 2, total: 2 });
  });

  it('turning the companion off pauses but keeps the index (SEM-4)', async () => {
    const w = await started(await world({ ...ON }, 2));
    await w.setSetting('ai.enabled', false);
    expect(w.indexer.getSnapshot()).toEqual({ state: 'paused', reason: 'companion_off', ready: 2, total: 2 });
  });

  it('re-indexes an edited entry 30 s after the last change, sending only changed chunks (SEM-3)', async () => {
    const w = await started(await world({ ...ON }, 2));
    const sent = () => w.platform.aiEmbeds.flatMap((e) => e.inputs);
    expect(sent()).toHaveLength(2);
    w.clock.advance();
    await w.repos.journal.update(w.ids[0]!, { body: 'Body 0, longer now.' });
    journalChanged();
    await tick(20_000);
    // A second change restarts the wait.
    journalChanged();
    await tick(20_000);
    expect(sent()).toHaveLength(2);
    await tick(10_000);
    expect(sent()).toEqual(['Entry 0\n\nBody 0', 'Entry 1\n\nBody 1', 'Entry 0\n\nBody 0, longer now.']);
    expect(w.indexer.getSnapshot()).toEqual({ state: 'ready', ready: 2, total: 2 });

    // A change that leaves the text alone (another date) sends nothing.
    w.clock.advance();
    await w.repos.journal.update(w.ids[1]!, { entryDate: '2026-08-02' });
    journalChanged();
    await tick(30_000);
    expect(sent()).toHaveLength(3);
    expect(await w.count()).toEqual({ ready: 2, total: 2 });
  });

  it('a new search model, or a new digest of the same one, rebuilds the index (SEM-3)', async () => {
    const w = await started(await world({ ...ON }, 2));
    const other = 'nomic-embed-text:latest';
    w.platform.aiStatus = {
      running: true,
      models: [
        { name: MODEL, sizeBytes: 1, kind: 'embedding', digest: 'd1' },
        { name: other, sizeBytes: 1, kind: 'embedding', digest: 'n1' },
      ],
    };
    await w.setSetting('ai.embed_model', other);
    expect(await w.repos.journalChunks.forModel(MODEL)).toEqual([]);
    expect(await w.repos.journalChunks.count(other)).toEqual({ ready: 2, total: 2 });

    // Next start, Ollama has updated the model under the same name.
    w.indexer.close();
    w.platform.aiStatus = {
      running: true,
      models: [{ name: other, sizeBytes: 1, kind: 'embedding', digest: 'n2' }],
    };
    const embedsBefore = w.platform.aiEmbeds.length;
    const again = createJournalIndexer({
      repos: w.repos,
      ai: w.platform.ai,
      queryClient: w.queryClient,
      timing: TIMING,
    });
    open.push(again);
    again.start();
    await settle();
    expect(w.platform.aiEmbeds.length).toBe(embedsBefore + 2);
    expect(w.db.prepare('SELECT DISTINCT model_digest AS d FROM journal_index_state').all()).toEqual([
      { d: 'n2' },
    ]);
  });

  it('says when the program wants a key or is loading, not that the model is gone (AI-22)', async () => {
    const models = [{ name: MODEL, sizeBytes: 1, kind: 'embedding' as const, digest: 'd1' }];
    for (const [waiting, reason, wait] of [
      [{ needsKey: true }, 'needs_key', TIMING.retryMs],
      [{ loading: true }, 'program_loading', TIMING.wakeMs],
    ] as const) {
      const w = await world();
      w.platform.aiStatus = { running: true, ...waiting, models: [] };
      await started(w);
      expect(w.indexer.getSnapshot()).toMatchObject({ state: 'paused', reason, total: 3 });
      // It goes on by itself, sooner after loading.
      w.platform.aiStatus = { running: true, models };
      await tick(wait - 1);
      expect(w.indexer.getSnapshot().state).toBe('paused');
      await tick(1);
      expect(w.indexer.getSnapshot().state).toBe('indexing');
      w.indexer.close();
    }
    // Asked again elsewhere (a key saved, Check again): at once.
    const w = await world();
    w.platform.aiStatus = { running: true, needsKey: true, models: [] };
    await started(w);
    w.platform.aiStatus = { running: true, models };
    w.queryClient.setQueryData(aiKeys.statusFor('llama_cpp', 9931), w.platform.aiStatus);
    await settle();
    expect(w.indexer.getSnapshot().state).toBe('indexing');
  });

  it('keeps the index while the program doesn’t say which model it is (SEM-3)', async () => {
    const w = await started(await world({ ...ON }, 2));
    let looks = 0;
    const status = (digest: string) => {
      w.platform.aiStatus = {
        running: true,
        models: [{ name: MODEL, sizeBytes: 1, kind: 'embedding', digest }],
      };
      // Any settings change makes it look again.
      return w.setSetting('ai.port', 5000 + ++looks);
    };
    const sent = () => w.platform.aiEmbeds.flatMap((e) => e.inputs).length;
    const digests = () => w.db.prepare('SELECT DISTINCT model_digest AS d FROM journal_index_state').all();
    expect(sent()).toBe(2);
    await status('');
    expect(w.indexer.getSnapshot()).toEqual({ state: 'ready', ready: 2, total: 2 });
    await status('d1');
    expect(sent()).toBe(2);
    expect(digests()).toEqual([{ d: 'd1' }]);
    // Unknown and then really another: only then is it built again.
    await status('');
    expect(sent()).toBe(2);
    await status('d2');
    expect(sent()).toBe(4);
    expect(digests()).toEqual([{ d: 'd2' }]);
  });

  it('starts over when the vectors’ length changes, whatever the digest says (SEM-3)', async () => {
    const w = await started(await world({ ...ON }, 3));
    await tick(250);
    expect(w.indexer.getSnapshot()).toEqual({ state: 'ready', ready: 3, total: 3 });
    w.platform.aiDims = 768;
    w.clock.advance();
    await w.repos.journal.update(w.ids[0]!, { body: 'Edited' });
    journalChanged();
    await tick(30_000);
    // The first new vector showed it: nothing old is left to compare with.
    expect(await w.count()).toEqual({ ready: 0, total: 3 });
    expect(w.indexer.getSnapshot()).toEqual({ state: 'indexing', ready: 0, total: 3 });
    await tick(250);
    await tick(250);
    expect(w.indexer.getSnapshot()).toEqual({ state: 'ready', ready: 3, total: 3 });
    expect(w.db.prepare('SELECT DISTINCT dims AS d FROM journal_chunks').all()).toEqual([{ d: 768 }]);
  });

  it('carries on where it stopped on the next start', async () => {
    const w = await started(await world({ ...ON }, 4));
    expect((await w.count()).ready).toBe(2);
    w.indexer.close();
    await tick(1000);
    expect((await w.count()).ready).toBe(2);
    const again = createJournalIndexer({
      repos: w.repos,
      ai: w.platform.ai,
      queryClient: w.queryClient,
      timing: TIMING,
    });
    open.push(again);
    again.start();
    await settle();
    await tick(250);
    expect(again.getSnapshot()).toEqual({ state: 'ready', ready: 4, total: 4 });
    expect(w.platform.aiEmbeds.flatMap((e) => e.inputs)).toHaveLength(4);
  });

  it('Clear search index deletes it at once and rebuilds it (SEM-4)', async () => {
    const w = await started(await world({ ...ON }, 2));
    const cleared = w.indexer.clear();
    await cleared;
    expect(w.db.prepare('SELECT count(*) AS n FROM journal_index_state').get()).toEqual({ n: 0 });
    await settle();
    expect(w.indexer.getSnapshot()).toEqual({ state: 'ready', ready: 2, total: 2 });
    expect(w.platform.aiEmbeds.flatMap((e) => e.inputs)).toHaveLength(4);
  });

  it('says when the search model fails, without journal text, and tries again later', async () => {
    const w = await world({ ...ON }, 2);
    w.platform.aiError = new AiError('model_missing', 'the model isn’t downloaded');
    await started(w);
    expect(w.indexer.getSnapshot()).toEqual({
      state: 'failed',
      ready: 0,
      total: 2,
      error: 'the model isn’t downloaded',
    });
    await tick(60_000);
    expect(w.indexer.getSnapshot()).toEqual({ state: 'ready', ready: 2, total: 2 });
  });

  it('stops for good when closed: nothing more is sent', async () => {
    const w = await started(await world({ ...ON }, 6));
    w.indexer.close();
    const sent = w.platform.aiEmbeds.length;
    await tick(10_000);
    journalChanged();
    await tick(60_000);
    expect(w.platform.aiEmbeds.length).toBe(sent);
  });

  it('keeps the same snapshot object until something changes', async () => {
    const w = await started(await world({ ...ON }, 2));
    const first = w.indexer.getSnapshot();
    expect(w.indexer.getSnapshot()).toBe(first);
    await w.setSetting('profile.display_name', 'Sam');
    expect(w.indexer.getSnapshot()).toBe(first);
  });
});
