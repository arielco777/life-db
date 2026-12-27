import { setup } from './helpers';
import { fakePlatform } from './fakePlatform';
import { companionJournal, EXCERPT_CHARS, indexBatch } from '@/features/ask/companionJournal';
import type { ResolvedQuestion } from '@/domain/services/ai/resolve';

const ask = (q: Partial<ResolvedQuestion>): Pick<ResolvedQuestion, 'type' | 'period' | 'words'> => ({
  type: 'journal',
  period: { from: null, to: '2026-08-14' },
  words: [],
  ...q,
});
const on = { 'ai.journal_access': true };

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
    expect(await companionJournal(repos, { 'ai.journal_access': false }, ask({ words: ['move'] }))).toEqual(
      [],
    );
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
