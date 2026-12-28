import { setup } from './helpers';
import { fakePlatform } from './fakePlatform';
import { companionJournal, EXCERPT_CHARS, indexBatch } from '@/features/ask/companionJournal';
import { AiError } from '@/platform/PlatformService';
import type { ResolvedQuestion } from '@/domain/services/ai/resolve';

const ask = (q: Partial<ResolvedQuestion>): Pick<ResolvedQuestion, 'type' | 'period' | 'words'> => ({
  type: 'journal',
  period: { from: null, to: '2026-08-14' },
  words: [],
  ...q,
});
const on = {
  'ai.enabled': true,
  'ai.journal_access': true,
  'ai.embed_model': '',
  'ai.model': 'qwen2.5:7b',
  date_format: 'MMM d, yyyy',
};

async function withEntries() {
  const ctx = await setup('2026-08-14T12:00:00');
  const j = ctx.repos.journal;
  const move = await j.create({ entryDate: '2026-03-02', title: 'The move', body: 'We moved to the coast.' });
  const boxes = await j.create({ entryDate: '2026-03-05', body: 'Still unpacking boxes after the move.' });
  const secret = await j.create({
    entryDate: '2026-03-06',
    title: 'Private',
    body: 'The move was hard on us.',
  });
  await j.setKeepFromAi(secret.id, true);
  const beach = await j.create({ entryDate: '2026-08-10', title: 'Beach', body: 'Swam in the sea.' });
  return { ...ctx, move, boxes, secret, beach };
}

describe('companionJournal (task 72.4, AI-14..16, NFR-52)', () => {
  it('reads nothing with journal access off', async () => {
    const { repos } = await withEntries();
    const search = vi.spyOn(repos.search, 'search');
    const get = vi.spyOn(repos.journal, 'get');
    expect(
      await companionJournal(repos, { ...on, 'ai.journal_access': false }, ask({ words: ['move'] })),
    ).toEqual([]);
    expect(search).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it('finds entries matching any word, newest first, never one kept from the companion', async () => {
    const { repos, move, boxes } = await withEntries();
    const found = await companionJournal(repos, on, ask({ words: ['move', 'unpacking'] }));
    expect(found).toEqual([
      { entryId: boxes.id, entryDate: '2026-03-05', text: 'Still unpacking boxes after the move.' },
      { entryId: move.id, entryDate: '2026-03-02', title: 'The move', text: 'We moved to the coast.' },
    ]);
    expect(JSON.stringify(found)).not.toContain('hard on us');
  });

  it('keeps to the period, and browses the newest entries for a journal question without words', async () => {
    const { repos, beach, boxes, move } = await withEntries();
    expect(
      await companionJournal(
        repos,
        on,
        ask({ words: ['move'], period: { from: '2026-03-03', to: '2026-03-31' } }),
      ),
    ).toMatchObject([{ entryId: boxes.id }]);
    expect((await companionJournal(repos, on, ask({}))).map((x) => x.entryId)).toEqual([
      beach.id,
      boxes.id,
      move.id,
    ]);
    expect(
      await companionJournal(repos, on, ask({ period: { from: '2026-08-01', to: '2026-08-14' } })),
    ).toMatchObject([{ entryId: beach.id }]);
  });

  it('adds nothing to other questions without words', async () => {
    const { repos } = await withEntries();
    expect(await companionJournal(repos, on, ask({ type: 'habit' }))).toEqual([]);
    expect(await companionJournal(repos, on, ask({ type: 'habit', words: ['sea'] }))).toHaveLength(1);
  });

  it('looks for the topic, not for common words around it', async () => {
    const { repos, beach } = await withEntries();
    expect(
      (await companionJournal(repos, on, ask({ words: ['being in the sea'] }))).map((x) => x.entryId),
    ).toEqual([beach.id]);
  });

  it('gives at most 5 excerpts of about 400 characters', async () => {
    const { repos } = await setup('2026-08-14T12:00:00');
    for (let d = 1; d <= 8; d++)
      await repos.journal.create({
        entryDate: `2026-07-0${d}`,
        body: `${'filler words here '.repeat(40)}the garden grew ${'and more after '.repeat(30)}`,
      });
    const found = await companionJournal(repos, on, ask({ words: ['garden'] }));
    expect(found.map((x) => x.entryDate)).toEqual([
      '2026-07-08',
      '2026-07-07',
      '2026-07-06',
      '2026-07-05',
      '2026-07-04',
    ]);
    for (const x of found) {
      expect(x.text.length).toBeLessThanOrEqual(EXCERPT_CHARS + 2);
      expect(x.text).toContain('the garden grew');
    }
  });

  it('skips an entry kept from the companion even if the search returned it', async () => {
    const { repos, secret } = await withEntries();
    vi.spyOn(repos.search, 'search').mockResolvedValue({
      hits: [{ type: 'journal_entry', id: secret.id, date: '2026-03-06', snippet: '' }],
      tags: [],
    });
    expect(await companionJournal(repos, on, ask({ words: ['move'] }))).toEqual([]);
  });
});

describe('excerpts by meaning (V1.4.1 task 78.2, SEM-7)', () => {
  const MODEL = 'mxbai-embed-large:latest';
  const settings = { ...on, 'ai.embed_model': MODEL };
  const at = (similarity: number) => [similarity, Math.sqrt(1 - similarity * similarity)];
  /** Before every search, never before an entry. */
  const PREFIX = 'Represent this sentence for searching relevant passages: ';

  /** Entries with their similarity to any search; indexed. */
  async function world(entries: { date: string; title?: string; body: string; similarity?: number }[]) {
    const ctx = await setup('2026-08-14T12:00:00');
    const platform = fakePlatform();
    platform.aiVectors.set(PREFIX, [1, 0]);
    const ids: string[] = [];
    for (const e of entries) {
      if (e.similarity !== undefined) platform.aiVectors.set(e.body.slice(-20), at(e.similarity));
      const made = await ctx.repos.journal.create({ entryDate: e.date, title: e.title, body: e.body });
      ids.push(made.id);
    }
    const signal = new AbortController().signal;
    await indexBatch(
      ctx.repos,
      platform.ai,
      settings,
      { model: MODEL, digest: 'd1', documentPrefix: '' },
      { limit: 50, signal },
    );
    platform.aiEmbeds.length = 0;
    const find = (q: Partial<ResolvedQuestion>, s = settings) =>
      companionJournal(ctx.repos, s, ask(q), { ai: platform.ai, signal });
    /** The entries found, as their position in `entries`. */
    const order = async (...args: Parameters<typeof find>) =>
      (await find(...args)).map((x) => ids.indexOf(x.entryId));
    return { ...ctx, platform, find, order };
  }

  const MIXED = [
    { date: '2026-08-01', body: 'Too much on every list.', similarity: 0.6 },
    { date: '2026-03-01', title: 'Swamped', body: 'Emails until midnight.' },
    { date: '2026-05-01', body: 'I felt swamped at work.' },
    { date: '2026-06-01', body: 'Still swamped, and tired.' },
    { date: '2026-08-10', body: 'Deadlines everywhere I look.', similarity: 0.58 },
    { date: '2026-08-12', body: 'Swam in the sea.' },
  ];

  it('puts title matches first, then the text (newest first), then the most similar', async () => {
    const w = await world(MIXED);
    expect(await w.order({ words: ['feeling swamped'] })).toEqual([1, 3, 2, 0, 4]);
    expect(w.platform.aiEmbeds).toHaveLength(1);
    expect(w.platform.aiEmbeds[0]!.inputs).toEqual([`${PREFIX}feeling swamped`]);
    // No recheck in Ask.
    expect(w.platform.aiRequests).toEqual([]);
  });

  it('gives an entry found both ways once, with the text around the word', async () => {
    const w = await world([
      {
        date: '2026-05-01',
        body: `${'Quiet day. '.repeat(60)}Then I was swamped again.`,
        similarity: 0.7,
      },
    ]);
    const found = await w.find({ words: ['swamped'] });
    expect(found).toHaveLength(1);
    expect(found[0]!.text).toContain('swamped again');
  });

  it('gives a similar entry as the start of its best chunk, without repeating the title', async () => {
    const w = await world([
      { date: '2026-05-01', title: 'Work', body: 'Too much on every list.', similarity: 0.6 },
      {
        date: '2026-04-01',
        title: 'Long',
        body: `${'Walked by the river. '.repeat(47)}\n\n${'Deadlines all over. '.repeat(30)}Everything at once now.`,
        similarity: 0.58,
      },
    ]);
    const [short, long] = await w.find({ words: ['zebra'] });
    expect(short).toMatchObject({ title: 'Work', text: 'Too much on every list.' });
    expect(long!.text).toMatch(/^Deadlines all over\./);
    expect(long!.text.length).toBeLessThanOrEqual(EXCERPT_CHARS + 2);
  });

  it('keeps to the question’s period, and to 5 excerpts', async () => {
    const w = await world([
      ...MIXED,
      { date: '2026-08-11', body: 'Never enough hours today.', similarity: 0.57 },
    ]);
    expect(await w.order({ words: ['swamped'] })).toHaveLength(5);
    expect(await w.order({ words: ['swamped'], period: { from: '2026-08-05', to: '2026-08-14' } })).toEqual([
      4, 6,
    ]);
  });

  it('is only for journal questions with words, with a search model', async () => {
    const w = await world(MIXED);
    await w.find({});
    await w.find({ type: 'habit', words: ['swamped'] });
    // Newest first, as before search by meaning.
    expect(await w.order({ words: ['swamped'] }, on)).toEqual([3, 2, 1]);
    expect(w.platform.aiEmbeds).toEqual([]);
  });

  it('uses the word matches alone when the search model fails', async () => {
    const w = await world(MIXED);
    w.platform.aiError = new AiError('unreachable');
    expect(await w.order({ words: ['swamped'] })).toEqual([3, 2, 1]);
  });
});

describe('indexBatch (V1.4.1, SEM-8)', () => {
  it('sends nothing and writes nothing with journal access off, even if called', async () => {
    const { repos, db } = await setup();
    await repos.journal.create({ entryDate: '2026-08-01', title: 'Private', body: 'Not for the model' });
    const platform = fakePlatform();
    const m = { model: 'mxbai-embed-large:latest', digest: 'd1', documentPrefix: '' };
    const signal = new AbortController().signal;
    expect(
      await indexBatch(repos, platform.ai, { 'ai.journal_access': false }, m, { limit: 8, signal }),
    ).toBe(0);
    expect(platform.aiEmbeds).toEqual([]);
    expect(db.prepare('SELECT count(*) AS n FROM journal_index_state').get()).toEqual({ n: 0 });
    // With access on, the same call indexes it, the document prefix first.
    expect(
      await indexBatch(
        repos,
        platform.ai,
        { 'ai.journal_access': true },
        { ...m, documentPrefix: 'doc: ' },
        { limit: 8, signal },
      ),
    ).toBe(1);
    expect(platform.aiEmbeds).toEqual([{ model: m.model, inputs: ['doc: Private\n\nNot for the model'] }]);
  });
});
