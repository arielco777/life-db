import { setup } from './helpers';
import { createNodeDriver } from './nodeDriver';
import { migrate, MIGRATIONS } from '@/data/sqlite';
import { naturalId } from '@/domain/ids';
import { parseExport } from '@/domain/importFile';
import type { NewChunk } from '@/domain/repositories';
import { DEFAULT_SETTINGS } from '@/domain/types';

// Search by meaning's index (V1.4.1, task 76.3; SEM-2, SEM-3, SEM-4, SEM-9).

type Ctx = Awaited<ReturnType<typeof setup>>;

const M = 'mxbai-embed-large:latest';
const chunk = (seq: number, hash = `h${seq}`): NewChunk => ({
  seq,
  contentHash: hash,
  start: seq * 100,
  length: 100,
  vector: 'AACAPw==',
  dims: 1,
});

const ORDER = { journal_chunks: 'entry_id, model, seq', journal_index_state: 'entry_id, model' };
const rows = (ctx: Ctx, table: keyof typeof ORDER) =>
  ctx.db.prepare(`SELECT * FROM ${table} ORDER BY ${ORDER[table]}`).all();

async function entry(ctx: Ctx, title = 'Beach') {
  return ctx.repos.journal.create({ entryDate: '2026-08-01', title, body: 'Swam in the sea.' });
}

/** Indexes an entry as the indexer would: with the `updatedAt` it read. */
async function index(ctx: Ctx, id: string, chunks = [chunk(0), chunk(1)], digest = 'd1', model = M) {
  // Raw, so deleted entries can be tried too.
  const [e] = ctx.db.prepare('SELECT updated_at FROM journal_entries WHERE id = ?').all(id) as {
    updated_at: string;
  }[];
  await ctx.repos.journalChunks.replace(id, e!.updated_at, model, digest, chunks);
}

describe('migration 9 → 10 (task 76.3)', () => {
  it('adds the empty index tables and changes no existing row', async () => {
    const driver = createNodeDriver();
    await migrate(driver, { migrations: MIGRATIONS.slice(0, 9) });
    await driver.execute(
      "INSERT INTO journal_entries (id, entry_date, title, body, created_at, updated_at) VALUES ('j1', '2026-08-01', 'Beach', 'Swam', 'c', 'u')",
    );
    const before = await driver.query('SELECT * FROM journal_entries');
    expect(await migrate(driver)).toEqual({ from: 9, to: 10 });
    expect(await driver.query('SELECT * FROM journal_entries')).toEqual(before);
    for (const t of ['journal_chunks', 'journal_index_state'])
      expect(await driver.query(`SELECT count(*) AS n FROM ${t}`)).toEqual([{ n: 0 }]);
    expect(await driver.query('PRAGMA foreign_key_check')).toEqual([]);
  });
});

describe('the search model setting (SEM-1)', () => {
  it('is empty by default and takes a model name', async () => {
    const { repos } = await setup();
    expect(DEFAULT_SETTINGS['ai.embed_model']).toBe('');
    expect((await repos.settings.getAll())['ai.embed_model']).toBe('');
    await repos.settings.set('ai.embed_model', M);
    expect((await repos.settings.getAll())['ai.embed_model']).toBe(M);
  });
});

describe('JournalChunkRepository (design §2.3)', () => {
  it('stores chunks with natural IDs and a state row, and reads them back by model', async () => {
    const ctx = await setup();
    const e = await entry(ctx);
    await index(ctx, e.id);
    const stored = await ctx.repos.journalChunks.forModel(M);
    expect(stored).toEqual([
      {
        id: naturalId('journal_chunk', e.id, '0', M),
        entryId: e.id,
        seq: 0,
        start: 0,
        length: 100,
        vector: 'AACAPw==',
        dims: 1,
      },
      {
        id: naturalId('journal_chunk', e.id, '1', M),
        entryId: e.id,
        seq: 1,
        start: 100,
        length: 100,
        vector: 'AACAPw==',
        dims: 1,
      },
    ]);
    expect(await ctx.repos.journalChunks.forModel('other')).toEqual([]);
    expect(await ctx.repos.journalChunks.hashes(e.id, M)).toEqual(
      new Map([
        [0, 'h0'],
        [1, 'h1'],
      ]),
    );
    expect(rows(ctx, 'journal_index_state')).toEqual([
      { entry_id: e.id, model: M, model_digest: 'd1', indexed_at: expect.any(String) },
    ]);
  });

  it('keeps unchanged chunks, rewrites changed ones and drops the ones past the end', async () => {
    const ctx = await setup();
    const e = await entry(ctx);
    await index(ctx, e.id, [chunk(0), chunk(1), chunk(2)]);
    const [first] = rows(ctx, 'journal_chunks') as { created_at: string }[];
    ctx.clock.advance();
    // Chunk 0 is unchanged but moved (a longer title): no vector, new offsets.
    const moved = { ...chunk(0), start: 5, vector: null, dims: null };
    await index(ctx, e.id, [moved, { ...chunk(1, 'changed'), vector: 'AAAAQA==' }]);
    const after = rows(ctx, 'journal_chunks') as {
      seq: number;
      start: number;
      content_hash: string;
      vector: string;
      created_at: string;
    }[];
    expect(after.map((r) => [r.seq, r.start, r.content_hash, r.vector])).toEqual([
      [0, 5, 'h0', 'AACAPw=='],
      [1, 100, 'changed', 'AAAAQA=='],
    ]);
    expect(after[0]!.created_at).toBe(first!.created_at);
    expect(after[1]!.created_at).not.toBe(first!.created_at);
  });

  it('writes a state row for an entry with no chunks, so it stops being pending', async () => {
    const ctx = await setup();
    const e = await entry(ctx);
    expect(await ctx.repos.journalChunks.pending(M, 10)).toEqual([e.id]);
    await index(ctx, e.id, []);
    expect(await ctx.repos.journalChunks.pending(M, 10)).toEqual([]);
    expect(await ctx.repos.journalChunks.count(M)).toEqual({ ready: 1, total: 1 });
  });

  it('writes nothing when the entry changed since it was read, so the edit is indexed later', async () => {
    const ctx = await setup();
    const e = await entry(ctx);
    ctx.clock.advance();
    await ctx.repos.journal.update(e.id, { body: 'Swam, then read.' });
    // The vectors were made from the text before the edit.
    await ctx.repos.journalChunks.replace(e.id, e.updatedAt, M, 'd1', [chunk(0)]);
    expect(rows(ctx, 'journal_chunks')).toEqual([]);
    expect(rows(ctx, 'journal_index_state')).toEqual([]);
    expect(await ctx.repos.journalChunks.pending(M, 10)).toEqual([e.id]);
  });

  it('lists pending entries: never indexed, or changed since, oldest change first, up to the limit', async () => {
    const ctx = await setup();
    const a = await entry(ctx, 'A');
    ctx.clock.advance();
    const b = await entry(ctx, 'B');
    ctx.clock.advance();
    const c = await entry(ctx, 'C');
    expect(await ctx.repos.journalChunks.pending(M, 2)).toEqual([a.id, b.id]);
    for (const x of [a, b, c]) await index(ctx, x.id);
    expect(await ctx.repos.journalChunks.pending(M, 10)).toEqual([]);
    expect(await ctx.repos.journalChunks.count(M)).toEqual({ ready: 3, total: 3 });

    ctx.clock.advance();
    await ctx.repos.journal.update(a.id, { title: 'A again' });
    expect(await ctx.repos.journalChunks.pending(M, 10)).toEqual([a.id]);
    expect(await ctx.repos.journalChunks.count(M)).toEqual({ ready: 2, total: 3 });
    // Another model has its own state; A changed last, so it comes last.
    expect(await ctx.repos.journalChunks.pending('other', 10)).toEqual([b.id, c.id, a.id]);
  });

  it('leaves out entries kept from the companion or deleted (SEM-2)', async () => {
    const ctx = await setup();
    const kept = await entry(ctx, 'Kept');
    const gone = await entry(ctx, 'Gone');
    const live = await entry(ctx, 'Live');
    await ctx.repos.journal.setKeepFromAi(kept.id, true);
    await ctx.repos.journal.remove(gone.id);
    expect(await ctx.repos.journalChunks.pending(M, 10)).toEqual([live.id]);
    expect(await ctx.repos.journalChunks.count(M)).toEqual({ ready: 0, total: 1 });
    // Nothing is written for them, even when asked.
    await index(ctx, kept.id);
    await index(ctx, gone.id);
    expect(rows(ctx, 'journal_chunks')).toEqual([]);
    expect(rows(ctx, 'journal_index_state')).toEqual([]);
  });

  it('drops other models, and the same model made by another digest (SEM-3)', async () => {
    const ctx = await setup();
    const a = await entry(ctx, 'A');
    const b = await entry(ctx, 'B');
    await index(ctx, a.id, [chunk(0)], 'd1');
    await index(ctx, b.id, [chunk(0)], 'd2');
    await index(ctx, a.id, [chunk(0)], 'x', 'other');
    await ctx.repos.journalChunks.removeOtherModels(M, 'd2');
    expect((await ctx.repos.journalChunks.forModel(M)).map((c) => c.entryId)).toEqual([b.id]);
    expect(await ctx.repos.journalChunks.forModel('other')).toEqual([]);
    expect(await ctx.repos.journalChunks.pending(M, 10)).toEqual([a.id]);
  });

  it('takes an empty digest as unknown, not as another one (SEM-3)', async () => {
    const ctx = await setup();
    const { journalChunks } = ctx.repos;
    const a = await entry(ctx, 'A');
    const b = await entry(ctx, 'B');
    const digests = () =>
      (rows(ctx, 'journal_index_state') as { model_digest: string }[]).map((r) => r.model_digest);
    const kept = async () => new Set((await journalChunks.forModel(M)).map((c) => c.entryId));
    await index(ctx, a.id, [chunk(0)], 'd1');
    await index(ctx, a.id, [chunk(0)], 'x', 'other');
    // Now unknown: other models still go, this one's rows stay as they are.
    await journalChunks.removeOtherModels(M, '');
    expect(await kept()).toEqual(new Set([a.id]));
    expect(digests()).toEqual(['d1']);
    // Known again and the same: a row stored meanwhile takes it.
    await index(ctx, b.id, [chunk(0)], '');
    await journalChunks.removeOtherModels(M, 'd1');
    expect(await kept()).toEqual(new Set([a.id, b.id]));
    expect(digests()).toEqual(['d1', 'd1']);
    // Known again but changed: a row stored meanwhile may be from either, so it goes too.
    await index(ctx, b.id, [chunk(0)], '');
    await journalChunks.removeOtherModels(M, 'd2');
    expect(await kept()).toEqual(new Set());
    expect(digests()).toEqual([]);
  });

  it('tells how long a model’s vectors are', async () => {
    const ctx = await setup();
    expect(await ctx.repos.journalChunks.dims(M)).toBeNull();
    const a = await entry(ctx, 'A');
    await index(ctx, a.id, [chunk(0)]);
    const [row] = rows(ctx, 'journal_chunks') as { dims: number }[];
    expect(await ctx.repos.journalChunks.dims(M)).toBe(row!.dims);
    expect(await ctx.repos.journalChunks.dims('other')).toBeNull();
  });

  it('removes one entry, or everything', async () => {
    const ctx = await setup();
    const a = await entry(ctx, 'A');
    const b = await entry(ctx, 'B');
    await index(ctx, a.id);
    await index(ctx, b.id);
    await ctx.repos.journalChunks.removeEntry(a.id);
    expect(new Set((await ctx.repos.journalChunks.forModel(M)).map((c) => c.entryId))).toEqual(
      new Set([b.id]),
    );
    expect(await ctx.repos.journalChunks.count(M)).toEqual({ ready: 1, total: 2 });
    await ctx.repos.journalChunks.removeAll();
    expect(rows(ctx, 'journal_chunks')).toEqual([]);
    expect(rows(ctx, 'journal_index_state')).toEqual([]);
  });
});

describe('the index is cleared with the journal (SEM-4, privacy sweep)', () => {
  it('deleting an entry deletes its vectors and state at once', async () => {
    const ctx = await setup();
    const a = await entry(ctx, 'A');
    const b = await entry(ctx, 'B');
    await index(ctx, a.id);
    await index(ctx, b.id);
    await ctx.repos.journal.remove(a.id);
    expect((rows(ctx, 'journal_chunks') as { entry_id: string }[]).every((r) => r.entry_id === b.id)).toBe(
      true,
    );
    expect(rows(ctx, 'journal_index_state')).toHaveLength(1);
  });

  it('Keep from companion deletes its vectors and state; turning it off makes it pending again', async () => {
    const ctx = await setup();
    const a = await entry(ctx);
    await index(ctx, a.id);
    await ctx.repos.journal.setKeepFromAi(a.id, true);
    expect(rows(ctx, 'journal_chunks')).toEqual([]);
    expect(rows(ctx, 'journal_index_state')).toEqual([]);
    ctx.clock.advance();
    await ctx.repos.journal.setKeepFromAi(a.id, false);
    expect(await ctx.repos.journalChunks.pending(M, 10)).toEqual([a.id]);
  });

  it('an import, merge or replace, clears the whole index, which is never exported (SEM-3, SEM-9)', async () => {
    for (const mode of ['merge', 'replace'] as const) {
      const ctx = await setup();
      const a = await entry(ctx);
      await index(ctx, a.id);
      const file = await ctx.repos.transfer.exportAll({ appVersion: '1.4.1' });
      expect(JSON.stringify(file)).not.toContain('AACAPw==');
      await ctx.repos.transfer.apply(await ctx.repos.transfer.plan(parseExport(JSON.stringify(file)), mode));
      expect(rows(ctx, 'journal_chunks'), mode).toEqual([]);
      expect(rows(ctx, 'journal_index_state'), mode).toEqual([]);
      expect(await ctx.repos.journalChunks.pending(M, 10), mode).toEqual([a.id]);
    }
  });

  it('an entry edited "in the future" (clock ahead, or imported) is indexed once, then current', async () => {
    const { repos, db } = await setup();
    const e = await repos.journal.create({ entryDate: '2026-08-01', body: 'From a computer ahead of us' });
    db.prepare('UPDATE journal_entries SET updated_at = ? WHERE id = ?').run(
      '2099-01-01T00:00:00.000Z',
      e.id,
    );
    expect(await repos.journalChunks.pending(M, 10)).toEqual([e.id]);
    await repos.journalChunks.replace(e.id, '2099-01-01T00:00:00.000Z', M, 'd1', []);
    expect(await repos.journalChunks.pending(M, 10)).toEqual([]);
    expect(await repos.journalChunks.count(M)).toEqual({ ready: 1, total: 1 });
    // Edited again, even to an earlier time: pending again.
    db.prepare('UPDATE journal_entries SET updated_at = ? WHERE id = ?').run(
      '2026-08-20T00:00:00.000Z',
      e.id,
    );
    expect(await repos.journalChunks.pending(M, 10)).toEqual([e.id]);
  });
});
