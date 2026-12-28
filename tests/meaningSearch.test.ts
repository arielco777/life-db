import { QueryClient } from '@tanstack/react-query';
import { fakePlatform } from './fakePlatform';
import { setup } from './helpers';
import { createAskRunner } from '@/app/askRunner';
import { journalChanged } from '@/app/journalChanges';
import type { SearchFilters } from '@/domain/repositories';
import type { Settings } from '@/domain/types';
import {
  dropIndex,
  indexBatch,
  meaningSearch,
  prepareIndex,
  type IndexModel,
} from '@/features/ask/companionJournal';
import { AiError } from '@/platform/PlatformService';

// Search by meaning over the index in memory (V1.4.1, task 77.3; SEM-5, SEM-6, SEM-8, NFR-57).

const MODEL = 'mxbai-embed-large:latest';
const PREFIX = 'Represent this sentence for searching relevant passages: ';
const INDEX: IndexModel = { model: MODEL, digest: 'd1', documentPrefix: '' };
const ON: Pick<Settings, 'ai.enabled' | 'ai.journal_access' | 'ai.embed_model' | 'ai.model' | 'date_format'> =
  {
    'ai.enabled': true,
    'ai.journal_access': true,
    'ai.embed_model': MODEL,
    'ai.model': 'qwen2.5:7b',
    date_format: 'yyyy-MM-dd',
  };
/** Unit vectors at an angle: cos(θ) to [1, 0] is the similarity to "overwhelmed". */
const at = (similarity: number) => [similarity, Math.sqrt(1 - similarity * similarity)];

async function world() {
  const ctx = await setup('2026-08-14T12:00:00');
  const platform = fakePlatform();
  const signal = new AbortController().signal;
  /** Indexes everything pending, as the indexer would. */
  const indexAll = async (settings: Pick<Settings, 'ai.journal_access'> = ON) => {
    while (await indexBatch(ctx.repos, platform.ai, settings, INDEX, { limit: 8, signal }));
  };
  const add = async (title: string, body: string, entryDate = '2026-08-01') => {
    ctx.clock.advance();
    return ctx.repos.journal.create({ entryDate, title, body });
  };
  const result = (query: string, filters: SearchFilters = {}, settings = ON) =>
    meaningSearch(ctx.repos, platform.ai, settings, query, filters, signal);
  const search = async (...args: Parameters<typeof result>) => (await result(...args)).matches;
  const ids = async (query: string, filters: SearchFilters = {}, settings = ON) =>
    (await search(query, filters, settings)).map((m) => m.entryId);
  return { ...ctx, platform, signal, indexAll, add, result, search, ids };
}

describe('meaningSearch (task 77.3)', () => {
  it('says the index is stale when the query’s vector has another length (SEM-3)', async () => {
    const w = await world();
    w.platform.aiVectors.set('overwhelmed', [1, 0]);
    w.platform.aiVectors.set('swamped', at(0.9));
    await w.add('One', 'swamped');
    // Nothing indexed isn't stale.
    expect(await w.result('overwhelmed')).toEqual({ matches: [], stale: false });
    await w.indexAll();
    expect(await w.result('overwhelmed')).toMatchObject({ matches: [{}], stale: false });
    w.platform.aiDims = 768;
    expect(await w.result('overwhelmed')).toEqual({ matches: [], stale: true });
    expect(await w.repos.journalChunks.count(MODEL)).toEqual({ ready: 1, total: 1 });
  });

  it('finds an entry that never uses the words, best first, with the query prefix', async () => {
    const w = await world();
    w.platform.aiVectors.set('overwhelmed', [1, 0]);
    w.platform.aiVectors.set('Drowning', at(0.9));
    w.platform.aiVectors.set('busy', at(0.85));
    const a = await w.add('Work', 'Drowning in tasks again.');
    const b = await w.add('Week', 'A busy week.');
    await w.add('Garden', 'Planted tomatoes.');
    await w.indexAll();
    const found = await w.search('times I felt overwhelmed');
    expect(found.map((m) => m.entryId)).toEqual([a.id, b.id]);
    expect(found[0]).toMatchObject({
      start: 0,
      length: 'Work\n\nDrowning in tasks again.'.length,
      checked: false,
    });
    expect(found[0]!.similarity).toBeCloseTo(0.9, 5);
    expect(w.platform.aiEmbeds.at(-1)).toEqual({
      model: MODEL,
      inputs: [`${PREFIX}times I felt overwhelmed`],
    });
  });

  it('keeps those at or above the floor and within the margin of the best, at most 5 (SEM-6)', async () => {
    const w = await world();
    w.platform.aiVectors.set('overwhelmed', [1, 0]);
    const sims = [0.6, 0.58, 0.56, 0.55, 0.54, 0.535, 0.52, 0.5];
    const made = [];
    for (const [i, s] of sims.entries()) {
      w.platform.aiVectors.set(`word${i}x`, at(s));
      made.push(await w.add(`E${i}`, `word${i}x`));
    }
    await w.indexAll();
    // Within 0.07 of 0.6: down to 0.53; then at most 5.
    expect(await w.ids('overwhelmed')).toEqual(made.slice(0, 5).map((e) => e.id));

    // Below the floor (0.47), nothing, however close to the best.
    const low = await world();
    low.platform.aiVectors.set('overwhelmed', [1, 0]);
    low.platform.aiVectors.set('faint', at(0.45));
    await low.add('Faint', 'faint');
    await low.indexAll();
    expect(await low.search('overwhelmed')).toEqual([]);
  });

  it('counts each entry once, by its best chunk', async () => {
    const w = await world();
    w.platform.aiVectors.set('overwhelmed', [1, 0]);
    w.platform.aiVectors.set('Swamped', at(0.95));
    w.platform.aiVectors.set('Tired', at(0.7));
    const long = `${'Tired after the walk. '.repeat(60)}\n\nSwamped by everything.`;
    const e = await w.add('', long);
    await w.indexAll();
    const found = await w.search('overwhelmed');
    expect(found).toHaveLength(1);
    expect(found[0]!.entryId).toBe(e.id);
    expect(found[0]!.similarity).toBeCloseTo(0.95, 5);
    expect(found[0]!.start).toBeGreaterThan(0);
  });

  it('applies the search filters: dates, category, tag and record types', async () => {
    const w = await world();
    w.platform.aiVectors.set('overwhelmed', [1, 0]);
    w.platform.aiVectors.set('swamped', at(0.9));
    const cat = await w.repos.categories.create({ name: 'Clients', color: '#336699' });
    const tag = await w.repos.tags.getOrCreate('stress');
    const july = await w.add('July', 'swamped', '2026-07-10');
    w.clock.advance();
    const aug = await w.repos.journal.create({
      entryDate: '2026-08-10',
      title: 'Aug',
      body: 'swamped',
      categoryId: cat.id,
      tagIds: [tag.id],
    });
    await w.indexAll();
    expect(await w.ids('overwhelmed')).toHaveLength(2);
    expect(await w.ids('overwhelmed', { from: '2026-08-01' })).toEqual([aug.id]);
    expect(await w.ids('overwhelmed', { to: '2026-07-31' })).toEqual([july.id]);
    expect(await w.ids('overwhelmed', { categoryId: cat.id })).toEqual([aug.id]);
    expect(await w.ids('overwhelmed', { categoryId: null })).toEqual([july.id]);
    expect(await w.ids('overwhelmed', { tagId: tag.id })).toEqual([aug.id]);
    expect(await w.ids('overwhelmed', { types: ['journal_entry', 'habit'] })).toHaveLength(2);
    const sent = w.platform.aiEmbeds.length;
    expect(await w.ids('overwhelmed', { types: ['habit'] })).toEqual([]);
    expect(w.platform.aiEmbeds).toHaveLength(sent); // not asked
  });

  it('sends nothing when it may not search, or nothing is indexed', async () => {
    const w = await world();
    await w.add('Work', 'Drowning in tasks.');
    expect(await w.search('overwhelmed')).toEqual([]); // nothing indexed yet
    await w.indexAll();
    const sent = w.platform.aiEmbeds.length;
    for (const settings of [
      { ...ON, 'ai.enabled': false },
      { ...ON, 'ai.journal_access': false },
      { ...ON, 'ai.embed_model': '' },
    ])
      expect(await w.search('overwhelmed', {}, settings)).toEqual([]);
    expect(await w.search('   ')).toEqual([]);
    expect(w.platform.aiEmbeds).toHaveLength(sent);
  });

  it('a kept or deleted entry is never found, even with its vectors still in memory', async () => {
    for (const how of ['keep', 'delete'] as const) {
      const w = await world();
      w.platform.aiVectors.set('overwhelmed', [1, 0]);
      w.platform.aiVectors.set('swamped', at(0.9));
      const gone = await w.add('Gone', 'swamped');
      const stays = await w.add('Stays', 'swamped too');
      await w.indexAll();
      expect(await w.ids('overwhelmed')).toHaveLength(2); // loaded into memory
      // Without the journal-changed notice, as if it were missed: the check at search time still
      // drops it, and forgets it.
      if (how === 'keep') await w.repos.journal.setKeepFromAi(gone.id, true);
      else await w.repos.journal.remove(gone.id);
      expect(await w.ids('overwhelmed'), how).toEqual([stays.id]);
      expect(await w.ids('overwhelmed'), how).toEqual([stays.id]);
      expect(
        w.db.prepare('SELECT count(*) AS n FROM journal_chunks WHERE entry_id = ?').get(gone.id),
      ).toEqual({
        n: 0,
      });
    }
  });

  it('a journal change empties the memory; the next search loads what the database allows', async () => {
    const w = await world();
    w.platform.aiVectors.set('overwhelmed', [1, 0]);
    w.platform.aiVectors.set('swamped', at(0.9));
    const gone = await w.add('Gone', 'swamped');
    await w.indexAll();
    expect(await w.ids('overwhelmed')).toEqual([gone.id]);
    const load = vi.spyOn(w.repos.journalChunks, 'forModel');
    await w.repos.journal.setKeepFromAi(gone.id, true);
    journalChanged();
    expect(await w.ids('overwhelmed')).toEqual([]);
    expect(load).toHaveBeenCalledWith(MODEL);
  });

  it('entries indexed after the first search are found without loading everything again', async () => {
    const w = await world();
    w.platform.aiVectors.set('overwhelmed', [1, 0]);
    w.platform.aiVectors.set('swamped', at(0.9));
    w.platform.aiVectors.set('buried', at(0.88));
    const first = await w.add('First', 'swamped');
    await w.indexAll();
    expect(await w.ids('overwhelmed')).toEqual([first.id]);
    const later = await w.add('Later', 'buried');
    await w.indexAll();
    const loadAll = vi.spyOn(w.repos.journalChunks, 'forModel');
    expect(await w.ids('overwhelmed')).toEqual([first.id, later.id]);
    expect(loadAll).not.toHaveBeenCalled();
  });

  it('clearing the index, or a new model, empties the memory too (SEM-3, SEM-4)', async () => {
    const w = await world();
    w.platform.aiVectors.set('overwhelmed', [1, 0]);
    w.platform.aiVectors.set('swamped', at(0.9));
    await w.add('One', 'swamped');
    await w.indexAll();
    expect(await w.ids('overwhelmed')).toHaveLength(1);
    await dropIndex(w.repos);
    expect(await w.ids('overwhelmed')).toEqual([]);
    await w.indexAll();
    expect(await w.ids('overwhelmed')).toHaveLength(1);
    await prepareIndex(w.repos, { model: MODEL, digest: 'd2' });
    expect(await w.ids('overwhelmed')).toEqual([]);
  });
});

describe('the recheck in meaningSearch (task 77.4)', () => {
  /** Three entries, similar at 0.9, 0.88 and 0.5: sent to the chat model as [3], [2] and [1]. */
  async function three() {
    const w = await world();
    w.platform.aiVectors.set('overwhelmed', [1, 0]);
    w.platform.aiVectors.set('Drowning', at(0.9));
    w.platform.aiVectors.set('busy', at(0.88));
    w.platform.aiVectors.set('Quiet', at(0.5));
    const best = await w.add('Work', 'Drowning in tasks again.');
    const next = await w.add('Week', 'A busy week.');
    const last = await w.add('', 'Quiet, but I could not stop thinking.', '2026-07-04');
    await w.indexAll();
    const controller = new AbortController();
    const checked = async (settings = ON, limitMs?: number) =>
      (
        await meaningSearch(w.repos, w.platform.ai, settings, 'overwhelmed', {}, controller.signal, {
          recheck: true,
          ...(limitMs === undefined ? {} : { limitMs }),
        })
      ).matches;
    const found = async (...args: Parameters<typeof checked>) =>
      (await checked(...args)).map((m) => [m.entryId, m.checked]);
    const fallback = [
      [best.id, false],
      [next.id, false],
    ];
    return { ...w, best, next, last, controller, checked, found, fallback };
  }
  const reply = (...entries: number[]) => JSON.stringify({ entries });
  const never = () => new Promise<never>(() => {});

  it('shows only what the chat model keeps, also below the margin, best first (SEM-5)', async () => {
    const w = await three();
    w.platform.aiRoutes.push(reply(1, 3));
    expect(await w.found()).toEqual([
      [w.best.id, true],
      [w.last.id, true],
    ]);
    expect(w.platform.aiRequests).toHaveLength(1);
    expect(w.platform.aiRequests[0]).toMatchObject({ op: 'route', model: 'qwen2.5:7b' });
    // An untitled entry goes by its date.
    expect(w.platform.aiRequests[0]!.messages[0]!.content).toContain(
      '[1] 2026-07-04\n\nQuiet, but I could not stop thinking.\n\n[2] Week\n\nA busy week.\n\n[3] Work\n\nDrowning',
    );
    expect(w.platform.ai.route.mock.calls[0]![2]).toMatchObject({ required: ['entries'] });
  });

  it('shows nothing when the chat model keeps none', async () => {
    const w = await three();
    w.platform.aiRoutes.push(reply());
    expect(await w.checked()).toEqual([]);
  });

  it('sends only the chunk that matched', async () => {
    const w = await world();
    w.platform.aiVectors.set('overwhelmed', [1, 0]);
    w.platform.aiVectors.set('Swamped', at(0.95));
    await w.add('Long', `${'Walked by the river. '.repeat(47)}\n\nSwamped by everything.`);
    await w.indexAll();
    await meaningSearch(w.repos, w.platform.ai, ON, 'overwhelmed', {}, w.signal, { recheck: true });
    const sent = w.platform.aiRequests[0]!.messages[0]!.content;
    expect(sent).toContain('[1] Long\n\nSwamped by everything.');
    expect(sent).not.toContain('river');
  });

  it('shows the closest when the answer is unusable, fails, or there is no chat model', async () => {
    const w = await three();
    w.platform.aiRoutes.push('Entries 1 and 3');
    expect(await w.found()).toEqual(w.fallback);
    w.platform.ai.route.mockRejectedValueOnce(new AiError('unreachable'));
    expect(await w.found()).toEqual(w.fallback);
    const asked = w.platform.ai.route.mock.calls.length;
    expect(await w.found({ ...ON, 'ai.model': '' })).toEqual(w.fallback);
    expect(w.platform.ai.route).toHaveBeenCalledTimes(asked);
  });

  it('stops waiting at the limit without cancelling, and drops the late answer (SEM-6)', async () => {
    const w = await three();
    let answer = (_: string) => {};
    let signal: AbortSignal | undefined;
    w.platform.ai.route.mockImplementationOnce((_m, _x, _s, given) => {
      signal = given;
      return new Promise((resolve) => (answer = resolve));
    });
    const found = await w.found(ON, 30);
    expect(found).toEqual(w.fallback);
    expect(signal!.aborted).toBe(false);
    answer(reply(1));
    await Promise.resolve();
    expect(found).toEqual(w.fallback);
  });

  it('has nothing without a vector by the limit, and asks the chat model nothing', async () => {
    const w = await three();
    w.platform.ai.embed.mockImplementationOnce(never);
    expect(await w.checked(ON, 30)).toEqual([]);
    expect(w.platform.aiRequests).toEqual([]);
  });

  it('one limit covers the vector and the recheck, 2 seconds by default', async () => {
    const w = await three();
    vi.useFakeTimers();
    try {
      const embed = w.platform.ai.embed.getMockImplementation()!;
      w.platform.ai.embed.mockImplementationOnce(async (...args) => {
        await new Promise((r) => setTimeout(r, 1500));
        return embed(...args);
      });
      w.platform.ai.route.mockImplementationOnce(never);
      let done = false;
      const search = w.found().finally(() => (done = true));
      await vi.advanceTimersByTimeAsync(1990);
      expect(w.platform.ai.route).toHaveBeenCalledOnce();
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(10);
      expect(await search).toEqual(w.fallback);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a new search cancels the recheck', async () => {
    const w = await three();
    w.platform.ai.route.mockImplementationOnce(
      (_m, _x, _s, signal) =>
        new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new AiError('cancelled')))),
    );
    const search = w.checked();
    await vi.waitFor(() => expect(w.platform.ai.route).toHaveBeenCalled());
    w.controller.abort();
    await expect(search).rejects.toMatchObject({ kind: 'cancelled' });
  });

  it('an entry kept or deleted while searching is neither sent nor shown (SEM-8)', async () => {
    for (const how of ['keep', 'delete'] as const) {
      const w = await three();
      const indexable = w.repos.journalChunks.indexable.bind(w.repos.journalChunks);
      vi.spyOn(w.repos.journalChunks, 'indexable').mockImplementationOnce(async (...args) => {
        const allowed = await indexable(...args);
        if (how === 'keep') await w.repos.journal.setKeepFromAi(w.best.id, true);
        else await w.repos.journal.remove(w.best.id);
        return allowed;
      });
      w.platform.aiRoutes.push('not usable');
      expect(await w.found(), how).toEqual([[w.next.id, false]]);
      expect(JSON.stringify(w.platform.aiRequests)).not.toContain('Drowning');
    }
  });

  it('is only done when asked for, so Ask makes no extra request', async () => {
    const w = await three();
    expect((await w.search('overwhelmed')).map((m) => [m.entryId, m.checked])).toEqual(w.fallback);
    expect(w.platform.aiRequests).toEqual([]);
  });
});

describe('privacy through indexing, search and ask (NFR-57, SEM-8)', () => {
  const WORDS = ['Larkspur', 'Boxes everywhere'];
  const leaked = (text: string) => WORDS.filter((x) => text.includes(x));

  async function private_(journalAccess: boolean, keep: boolean) {
    const w = await world();
    await w.repos.settings.set('ai.enabled', true);
    await w.repos.settings.set('ai.model', 'qwen2.5:7b');
    await w.repos.settings.set('ai.journal_access', journalAccess);
    await w.repos.settings.set('ai.embed_model', MODEL);
    w.platform.aiVectors.set('overwhelmed', [1, 0]);
    w.platform.aiVectors.set('Larkspur', at(0.95));
    const move = await w.add('Boxes everywhere', 'We moved into the flat on Larkspur Street today.');
    await w.add('Garden', 'Planted tomatoes.');
    if (keep) await w.repos.journal.setKeepFromAi(move.id, true);
    const settings = { ...ON, 'ai.journal_access': journalAccess };

    await w.indexAll(settings);
    const { matches: found } = await meaningSearch(
      w.repos,
      w.platform.ai,
      settings,
      'overwhelmed by the move',
      {},
      w.signal,
      { recheck: true },
    );
    const rechecks = w.platform.aiRequests.map((x) => x.messages[0]!.content);

    const runner = createAskRunner({
      repos: w.repos,
      ai: w.platform.ai,
      queryClient: new QueryClient(),
      now: () => new Date('2026-08-14T12:00:00'),
    });
    // Words that match the entry, but aren't the ones looked for in the requests: the search's own
    // words are sent to the search model.
    w.platform.aiRoutes.push(JSON.stringify({ type: 'journal', words: ['flat', 'moved'] }));
    w.platform.aiAnswers.push('Fine.');
    await runner.ask(null, 'When did I write about the move?');
    await vi.waitFor(() => expect(runner.getSnapshot().run).toBeFalsy());
    runner.dispose();

    const sent = JSON.stringify([w.platform.aiEmbeds, w.platform.aiRequests]);
    const rows = w.db.prepare('SELECT count(*) AS n FROM journal_chunks WHERE entry_id = ?').get(move.id);
    return { found: found.map((m) => m.entryId), sent, rows, move, rechecks };
  }

  it('with journal access off, nothing of an entry reaches any request or the index', async () => {
    const r = await private_(false, false);
    expect(r.rechecks).toEqual([]);
    expect(r.found).toEqual([]);
    expect(leaked(r.sent)).toEqual([]);
    expect(r.rows).toEqual({ n: 0 });
  });

  it('with access on, an entry kept from the companion never reaches a request or the index', async () => {
    const r = await private_(true, true);
    expect(r.found).toEqual([]);
    // The recheck did run, with the other entry.
    expect(r.rechecks).toHaveLength(1);
    expect(r.rechecks[0]).toContain('Planted tomatoes.');
    expect(leaked(r.sent)).toEqual([]);
    expect(r.rows).toEqual({ n: 0 });
  });

  it('with access on and the entry not kept, it is indexed and found (the tests above can fail)', async () => {
    const r = await private_(true, false);
    expect(r.found).toEqual([r.move.id]);
    expect(leaked(r.sent)).toEqual(WORDS);
    expect(r.rechecks).toHaveLength(1);
    expect(leaked(r.rechecks[0]!)).toEqual(WORDS);
    expect(r.rows).toEqual({ n: 1 });
  });

  it.each([false, true])(
    'Ask finds an entry by meaning, unless it is kept: kept %s (SEM-7)',
    async (keep) => {
      const w = await world();
      for (const [key, value] of [
        ['ai.enabled', true],
        ['ai.model', 'qwen2.5:7b'],
        ['ai.journal_access', true],
        ['ai.embed_model', MODEL],
      ] as const)
        await w.repos.settings.set(key, value);
      w.platform.aiVectors.set('overwhelmed', [1, 0]);
      w.platform.aiVectors.set('Larkspur', at(0.95));
      const move = await w.add('Boxes everywhere', 'We moved into the flat on Larkspur Street today.');
      await w.add('Garden', 'I was overwhelmed by tomatoes.');
      await w.indexAll();
      expect(await w.ids('overwhelmed')).toContain(move.id); // its vector is in memory
      // Kept only now, after it was indexed.
      if (keep) await w.repos.journal.setKeepFromAi(move.id, true);
      w.platform.aiEmbeds.length = 0;

      const runner = createAskRunner({
        repos: w.repos,
        ai: w.platform.ai,
        queryClient: new QueryClient(),
        now: () => new Date('2026-08-14T12:00:00'),
      });
      w.platform.aiRoutes.push(JSON.stringify({ type: 'journal', words: ['overwhelmed'] }));
      w.platform.aiAnswers.push('Fine.');
      await runner.ask(null, 'When did I write about feeling overwhelmed?');
      await vi.waitFor(() => expect(runner.getSnapshot().run).toBeFalsy());
      runner.dispose();

      // The meaning path ran, and the answer was written from the other entry too.
      expect(w.platform.aiEmbeds).toHaveLength(1);
      const sent = JSON.stringify([w.platform.aiEmbeds, w.platform.aiRequests]);
      expect(sent).toContain('tomatoes');
      expect(leaked(sent)).toEqual(keep ? [] : WORDS);
    },
  );
});
