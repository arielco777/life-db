import { setup } from './helpers';
import { createNodeDriver } from './nodeDriver';
import { cleanUpOldChats } from '@/app/aiCleanup';
import { migrate, MIGRATIONS } from '@/data/sqlite';
import { DELETED_CHAT_TITLE } from '@/data/sqlite/repositories/aiChats';
import { parseExport } from '@/domain/importFile';
import type { ExportFile } from '@/domain/transfer';
import { DEFAULT_SETTINGS } from '@/domain/types';

// AI companion data (V1.4.0, phase 70; AI-8, AI-15, AI-16, AI-17).

type Ctx = Awaited<ReturnType<typeof setup>>;

/** A chat with a question and an answer citing one fact and the given journal entries. */
async function answered({ repos, clock }: Ctx, entries: { id: string; entryDate: string; title?: string }[]) {
  const chat = await repos.aiChats.create('How was my week?');
  await repos.aiChats.addMessage(chat.id, { role: 'user', content: 'How was my week?' });
  clock.advance();
  const answer = await repos.aiChats.addMessage(chat.id, { role: 'assistant', content: '' });
  await repos.aiChats.finishMessage(answer.id, {
    content: 'You ran three times [1] and wrote about the beach [2].',
    status: 'done',
    sources: [{ n: 1, text: 'Run: 3 times in the last 7 days', link: '/habits/run' }],
    excerpts: entries.map((e, i) => ({
      n: i + 2,
      entryId: e.id,
      entryDate: e.entryDate,
      title: e.title,
      text: `Excerpt ${i + 1}: swam in the sea`,
    })),
    route: { type: 'period', period: { kind: 'last_days', days: 7 } },
    model: 'qwen2.5:3b',
  });
  return { chat, answer };
}

const raw = (ctx: Ctx, sql: string, params: unknown[] = []) =>
  ctx.db.prepare(sql).all(...(params as never[])) as Record<string, unknown>[];

describe('migration 8 → 9 (task 70.1)', () => {
  it('adds the AI tables and keep_from_ai = 0, and changes no existing row', async () => {
    const driver = createNodeDriver();
    await migrate(driver, { migrations: MIGRATIONS.slice(0, 8) });
    await driver.execute(
      "INSERT INTO journal_entries (id, entry_date, title, body, created_at, updated_at) VALUES ('j1', '2026-08-01', 'Beach', 'Swam', 'c', 'u')",
    );
    const [before] = await driver.query('SELECT * FROM journal_entries');
    expect(await migrate(driver)).toEqual({ from: 8, to: 10 });
    const [after] = await driver.query('SELECT * FROM journal_entries');
    expect(after).toEqual({ ...before, keep_from_ai: 0 });
    for (const t of ['ai_chats', 'ai_messages', 'ai_message_excerpts'])
      expect(await driver.query(`SELECT count(*) AS n FROM ${t}`)).toEqual([{ n: 0 }]);
    await expect(
      driver.execute("UPDATE journal_entries SET keep_from_ai = 2 WHERE id = 'j1'"),
    ).rejects.toThrow(/CHECK/);
    expect(await driver.query('PRAGMA foreign_key_check')).toEqual([]);
  });
});

describe('AI settings (task 70.2)', () => {
  it('default to off, with no model and chats kept', async () => {
    const { repos } = await setup();
    const s = await repos.settings.getAll();
    expect(s).toMatchObject({
      'ai.enabled': false,
      'ai.model': '',
      'ai.journal_access': false,
      'ai.chats_keep_days': 0,
      'ai.intro_seen': false,
    });
    expect(DEFAULT_SETTINGS['ai.journal_access']).toBe(false);
  });

  it('accept only the offered cleanup periods', async () => {
    const { repos } = await setup();
    await repos.settings.set('ai.chats_keep_days', 90);
    expect((await repos.settings.getAll())['ai.chats_keep_days']).toBe(90);
    await expect(repos.settings.set('ai.chats_keep_days', 45 as never)).rejects.toThrow();
  });
});

describe('chats (task 70.3, AI-8)', () => {
  it('saves questions and answers in order, with what the answer was based on', async () => {
    const ctx = await setup();
    const entry = await ctx.repos.journal.create({ entryDate: '2026-08-10', title: 'Beach', body: 'Swam' });
    const { chat, answer } = await answered(ctx, [entry]);

    const got = (await ctx.repos.aiChats.get(chat.id))!;
    expect(got.chat.title).toBe('How was my week?');
    expect(got.messages.map((m) => [m.seq, m.role])).toEqual([
      [1, 'user'],
      [2, 'assistant'],
    ]);
    expect(got.messages[1]).toMatchObject({
      id: answer.id,
      content: 'You ran three times [1] and wrote about the beach [2].',
      status: 'done',
      kind: 'text',
      model: 'qwen2.5:3b',
      route: { type: 'period', period: { kind: 'last_days', days: 7 } },
      sources: [{ n: 1, text: 'Run: 3 times in the last 7 days', link: '/habits/run' }],
      excerpts: [
        {
          n: 2,
          entryId: entry.id,
          entryDate: '2026-08-10',
          title: 'Beach',
          text: 'Excerpt 1: swam in the sea',
          available: true,
        },
      ],
    });
    expect(got.messages[0]!.sources).toEqual([]);
  });

  it('lists live chats most recently used first, and renaming isn’t using', async () => {
    const { repos, clock } = await setup();
    const a = await repos.aiChats.create('First');
    clock.advance();
    const b = await repos.aiChats.create('Second');
    clock.advance();
    await repos.aiChats.addMessage(a.id, { role: 'user', content: 'Again' });
    expect((await repos.aiChats.list()).map((c) => c.title)).toEqual(['First', 'Second']);
    clock.advance();
    await repos.aiChats.rename(b.id, '  Money  ');
    expect((await repos.aiChats.list()).map((c) => c.title)).toEqual(['First', 'Money']);
    await expect(repos.aiChats.rename(b.id, ' ')).rejects.toThrow('1–120');
    await expect(repos.aiChats.create('x'.repeat(121))).rejects.toThrow('1–120');
    await expect(repos.aiChats.addMessage('nope', { role: 'user', content: 'Hi' })).rejects.toThrow(
      'Chat not found',
    );
  });

  it('keeps clarify options and saves a stopped answer', async () => {
    const { repos } = await setup();
    const chat = await repos.aiChats.create('How is jogging?');
    const clarify = await repos.aiChats.addMessage(chat.id, {
      role: 'assistant',
      kind: 'clarify',
      content: 'I couldn’t find a habit called “jogging”. Did you mean:',
      options: [{ label: 'Run', id: 'h1' }],
    });
    expect(clarify.options).toEqual([{ label: 'Run', id: 'h1' }]);
    const answer = await repos.aiChats.addMessage(chat.id, { role: 'assistant', content: '' });
    await repos.aiChats.finishMessage(answer.id, { content: 'You ran', status: 'stopped' });
    const got = (await repos.aiChats.get(chat.id))!;
    expect(got.messages.map((m) => [m.kind, m.status])).toEqual([
      ['clarify', 'done'],
      ['text', 'stopped'],
    ]);
  });

  it('removing a chat blanks every message, source, excerpt and its title', async () => {
    const ctx = await setup();
    const entry = await ctx.repos.journal.create({ entryDate: '2026-08-10', title: 'Beach', body: 'Swam' });
    const { chat, answer } = await answered(ctx, [entry]);
    const other = await ctx.repos.aiChats.create('Keep me');

    await ctx.repos.aiChats.remove(chat.id);
    expect(await ctx.repos.aiChats.get(chat.id)).toBeNull();
    expect((await ctx.repos.aiChats.list()).map((c) => c.id)).toEqual([other.id]);
    expect(raw(ctx, 'SELECT title, deleted_at FROM ai_chats WHERE id = ?', [chat.id])[0]).toMatchObject({
      title: DELETED_CHAT_TITLE,
      deleted_at: expect.any(String),
    });
    for (const m of raw(ctx, 'SELECT * FROM ai_messages WHERE chat_id = ?', [chat.id]))
      expect(m).toMatchObject({
        content: '',
        sources: null,
        route: null,
        options: null,
        deleted_at: expect.any(String),
      });
    expect(raw(ctx, 'SELECT text, title, deleted_at FROM ai_message_excerpts')).toEqual([
      { text: '', title: null, deleted_at: expect.any(String) },
    ]);
    // An answer that finishes after its chat was removed saves nothing.
    await ctx.repos.aiChats.finishMessage(answer.id, { content: 'Late', status: 'done' });
    expect(raw(ctx, 'SELECT content FROM ai_messages WHERE id = ?', [answer.id])).toEqual([{ content: '' }]);
  });

  it('removeAll and removeOlderThan (by last use) blank the same way', async () => {
    const { repos, clock, db } = await setup('2026-08-14T12:00:00');
    const old = await repos.aiChats.create('Old');
    clock.set('2026-08-20T12:00:00');
    const recent = await repos.aiChats.create('Recent');
    clock.set('2026-08-21T12:00:00');
    await repos.aiChats.addMessage(old.id, { role: 'user', content: 'Used again' }); // now recent
    const stale = await repos.aiChats.create('Stale');
    await db
      .prepare("UPDATE ai_chats SET updated_at = '2026-07-01T00:00:00.000Z' WHERE id = ?")
      .run(stale.id);

    expect(await repos.aiChats.removeOlderThan('2026-08-15T00:00:00.000Z')).toBe(1);
    expect((await repos.aiChats.list()).map((c) => c.title).sort()).toEqual(['Old', 'Recent']);
    await repos.aiChats.removeAll();
    expect(await repos.aiChats.list()).toEqual([]);
    expect(db.prepare('SELECT DISTINCT title FROM ai_chats').all()).toEqual([{ title: DELETED_CHAT_TITLE }]);
    expect(db.prepare("SELECT count(*) AS n FROM ai_messages WHERE content <> ''").get()).toEqual({ n: 0 });
    expect(recent.id).toBeTruthy();
  });

  it('startup cleanup removes chats older than the setting, and nothing when it’s Never', async () => {
    const { repos, clock } = await setup('2026-05-01T12:00:00');
    await repos.aiChats.create('Spring');
    clock.set('2026-08-10T12:00:00');
    await repos.aiChats.create('Last week');
    const now = new Date('2026-08-14T12:00:00Z');
    expect(await cleanUpOldChats(repos.aiChats, { 'ai.chats_keep_days': 0 }, now)).toBe(0);
    expect(await repos.aiChats.list()).toHaveLength(2);
    expect(await cleanUpOldChats(repos.aiChats, { 'ai.chats_keep_days': 30 }, now)).toBe(1);
    expect((await repos.aiChats.list()).map((c) => c.title)).toEqual(['Last week']);
  });
});

describe('journal privacy (task 70.3, AI-15, AI-16)', () => {
  it('deleting an entry clears its excerpts and leaves the answer text', async () => {
    const ctx = await setup();
    const beach = await ctx.repos.journal.create({ entryDate: '2026-08-10', title: 'Beach', body: 'Swam' });
    const work = await ctx.repos.journal.create({ entryDate: '2026-08-11', title: 'Work', body: 'Busy' });
    const { chat } = await answered(ctx, [beach, work]);

    await ctx.repos.journal.remove(beach.id);
    const [, answer] = (await ctx.repos.aiChats.get(chat.id))!.messages;
    expect(answer!.content).toBe('You ran three times [1] and wrote about the beach [2].');
    expect(answer!.excerpts).toEqual([
      { n: 2, entryId: beach.id, entryDate: '2026-08-10', title: undefined, text: '', available: false },
      expect.objectContaining({ n: 3, entryId: work.id, available: true, title: 'Work' }),
    ]);
  });

  it('Keep from companion clears excerpts the same way; turning it off brings nothing back', async () => {
    const ctx = await setup();
    const beach = await ctx.repos.journal.create({ entryDate: '2026-08-10', title: 'Beach', body: 'Swam' });
    expect(beach.keepFromAi).toBe(false);
    const { chat } = await answered(ctx, [beach]);

    ctx.clock.advance();
    await ctx.repos.journal.setKeepFromAi(beach.id, true);
    const kept = (await ctx.repos.journal.get(beach.id))!;
    expect(kept.keepFromAi).toBe(true);
    expect(kept.updatedAt > beach.updatedAt).toBe(true);
    const excerpt = () => (async () => (await ctx.repos.aiChats.get(chat.id))!.messages[1]!.excerpts[0])();
    expect(await excerpt()).toMatchObject({ text: '', available: false });

    await ctx.repos.journal.setKeepFromAi(beach.id, false);
    expect((await ctx.repos.journal.get(beach.id))!.keepFromAi).toBe(false);
    expect(await excerpt()).toMatchObject({ text: '', available: false });
    await expect(ctx.repos.journal.setKeepFromAi('nope', true)).rejects.toThrow('not found');
  });

  it('editing an entry never changes Keep from companion', async () => {
    const { repos } = await setup();
    const e = await repos.journal.create({ entryDate: '2026-08-10', body: 'Swam' });
    await repos.journal.setKeepFromAi(e.id, true);
    const edited = await repos.journal.update(e.id, { body: 'Swam far' });
    expect(edited.keepFromAi).toBe(true);
  });

  it('an answer finishing after its entry was deleted or kept saves no excerpt for it', async () => {
    const ctx = await setup();
    const { repos } = ctx;
    const gone = await repos.journal.create({ entryDate: '2026-08-09', body: 'Gone' });
    const kept = await repos.journal.create({ entryDate: '2026-08-10', body: 'Private' });
    const fine = await repos.journal.create({ entryDate: '2026-08-11', body: 'Fine' });
    const chat = await repos.aiChats.create('Week');
    const answer = await repos.aiChats.addMessage(chat.id, { role: 'assistant', content: '' });
    // While the answer streams:
    await repos.journal.remove(gone.id);
    await repos.journal.setKeepFromAi(kept.id, true);
    await repos.aiChats.finishMessage(answer.id, {
      content: 'Done',
      status: 'done',
      excerpts: [gone, kept, fine].map((e, i) => ({
        n: i + 1,
        entryId: e.id,
        entryDate: e.entryDate,
        text: e.body,
      })),
    });
    const [msg] = (await repos.aiChats.get(chat.id))!.messages;
    expect(msg!.excerpts.map((x) => x.entryId)).toEqual([fine.id]);
    expect(raw(ctx, 'SELECT count(*) AS n FROM ai_message_excerpts')).toEqual([{ n: 1 }]);
  });

  it('the companion’s search leaves out kept entries, with words and when browsing', async () => {
    const { repos } = await setup();
    const open = await repos.journal.create({
      entryDate: '2026-08-10',
      title: 'Beach',
      body: 'Swam in the sea',
    });
    const secret = await repos.journal.create({
      entryDate: '2026-08-11',
      title: 'Diary',
      body: 'Swam alone',
    });
    await repos.journal.setKeepFromAi(secret.id, true);
    const ids = (r: { hits: { id: string }[] }) => r.hits.map((h) => h.id).sort();
    const period = { types: ['journal_entry' as const], from: '2026-08-01', to: '2026-08-14' };

    // Ordinary search still finds both (the journal page isn't affected).
    expect(ids(await repos.search.search('swam', period))).toEqual([open.id, secret.id].sort());
    expect(ids(await repos.search.search('swam', { ...period, excludeKeptFromAi: true }))).toEqual([open.id]);
    expect(ids(await repos.search.search('', { ...period, excludeKeptFromAi: true }))).toEqual([open.id]);
    expect(ids(await repos.search.search('', period))).toEqual([open.id, secret.id].sort());
  });
});

describe('export format 7 (task 70.4, AI-17)', () => {
  const exportText = async ({ repos }: Ctx) =>
    JSON.stringify(await repos.transfer.exportAll({ appVersion: '1.4.0' }));
  const withoutDate = ({ exportedAt: _, ...rest }: ExportFile) => rest;

  it('carries chats, messages, excerpts and Keep from companion; replace gives the same file', async () => {
    const a = await setup();
    const beach = await a.repos.journal.create({ entryDate: '2026-08-10', title: 'Beach', body: 'Swam' });
    const work = await a.repos.journal.create({ entryDate: '2026-08-11', body: 'Busy' });
    await answered(a, [beach, work]);
    await a.repos.journal.setKeepFromAi(work.id, true); // its excerpt becomes a tombstone
    const removed = await answered(a, []);
    await a.repos.aiChats.remove(removed.chat.id);

    const file = parseExport(await exportText(a));
    expect(file).toMatchObject({ format: 7, schemaVersion: 10 });
    expect(file.journalEntries.map((j) => 'keepFromAi' in j && j.keepFromAi)).toEqual([false, true]);
    expect(file.aiChats).toHaveLength(2);
    expect(file.aiMessages).toHaveLength(4);
    expect(file.aiMessageExcerpts).toHaveLength(2);

    // Tombstones keep IDs and references, never titles, text, sources or options.
    const tombstones = [...file.aiChats, ...file.aiMessages, ...file.aiMessageExcerpts].filter(
      (r) => r.deletedAt,
    );
    expect(tombstones).toHaveLength(1 + 2 + 1);
    for (const t of tombstones)
      for (const key of ['title', 'content', 'sources', 'route', 'options', 'text', 'model'])
        expect(t).not.toHaveProperty(key);
    expect(file.aiMessages.find((m) => m.deletedAt)).toMatchObject({ chatId: removed.chat.id, seq: 1 });

    const b = await setup();
    await b.repos.transfer.apply(await b.repos.transfer.plan(file, 'replace'));
    expect(withoutDate(parseExport(await exportText(b)))).toEqual(withoutDate(file));
    expect((await b.repos.aiChats.list()).map((c) => c.title)).toEqual(['How was my week?']);
  });

  it('a format 6 file imports with no chats and nothing kept from the companion', async () => {
    const a = await setup();
    await a.repos.journal.create({ entryDate: '2026-08-10', body: 'Swam' });
    const old = JSON.parse(await exportText(a));
    delete old.aiChats;
    delete old.aiMessages;
    delete old.aiMessageExcerpts;
    for (const j of old.journalEntries) delete j.keepFromAi;
    const file = parseExport(JSON.stringify({ ...old, format: 6, schemaVersion: 8, appVersion: '1.3.3' }));
    expect(file.format).toBe(7);
    expect(file.aiChats).toEqual([]);
    expect(file.journalEntries[0]).toMatchObject({ keepFromAi: false });
  });

  it('a merged deletion or Keep from companion leaves no private text in this app’s chats', async () => {
    // Device A has a chat citing an entry; device B deleted the chat and kept the entry.
    const a = await setup();
    const beach = await a.repos.journal.create({ entryDate: '2026-08-10', title: 'Beach', body: 'Swam' });
    const { chat } = await answered(a, [beach]);
    const other = await a.repos.aiChats.create('Other');
    const otherAnswer = await a.repos.aiChats.addMessage(other.id, { role: 'assistant', content: '' });
    await a.repos.aiChats.finishMessage(otherAnswer.id, {
      content: 'About the beach [1]',
      status: 'done',
      excerpts: [{ n: 1, entryId: beach.id, entryDate: beach.entryDate, title: 'Beach', text: 'Swam' }],
    });
    const fromB = parseExport(await exportText(a));
    a.clock.advance(60_000);

    const b = await setup('2026-08-14T13:00:00');
    await b.repos.transfer.apply(await b.repos.transfer.plan(fromB, 'replace'));
    await b.repos.aiChats.remove(chat.id);
    await b.repos.journal.setKeepFromAi(beach.id, true);
    const file = parseExport(await exportText(b));

    await a.repos.transfer.apply(await a.repos.transfer.plan(file, 'merge'));
    expect(await a.repos.aiChats.get(chat.id)).toBeNull();
    expect(raw(a, 'SELECT title FROM ai_chats WHERE id = ?', [chat.id])).toEqual([
      { title: DELETED_CHAT_TITLE },
    ]);
    expect(
      raw(a, "SELECT count(*) AS n FROM ai_messages WHERE chat_id = ? AND content <> ''", [chat.id]),
    ).toEqual([{ n: 0 }]);
    // The other chat stays, but its excerpt of the now-kept entry is cleared.
    const [kept] = (await a.repos.aiChats.get(other.id))!.messages;
    expect(kept!.content).toBe('About the beach [1]');
    expect(kept!.excerpts).toEqual([expect.objectContaining({ text: '', available: false })]);
  });
});
