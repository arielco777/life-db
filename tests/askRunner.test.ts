import type { RouteResult } from '@/domain/services/ai/route';
import { QueryClient } from '@tanstack/react-query';
import { fakePlatform } from './fakePlatform';
import { setup } from './helpers';
import {
  CANT_ANSWER_TEXT,
  chatTitle,
  createAskRunner,
  ERROR_TEXT,
  errorText,
  JOURNAL_OFF_TEXT,
  NO_JOURNAL_MATCH_TEXT,
  type AskStep,
} from '@/app/askRunner';
import { flushBeforeClose } from '@/app/closeGuard';
import { eachDay } from '@/domain/services/dates';
import { AiError } from '@/platform/PlatformService';

const TODAY = '2026-08-14';
const MODEL = 'llama3.2:3b';
const route = (r: object) => JSON.stringify(r);

async function world({ journalAccess = false } = {}) {
  const ctx = await setup(`${TODAY}T12:00:00`);
  const { repos } = ctx;
  await repos.settings.set('ai.enabled', true);
  await repos.settings.set('ai.model', MODEL);
  await repos.settings.set('ai.journal_access', journalAccess);
  const sleep = await repos.habits.create({
    name: 'Sleep',
    type: 'number',
    unit: 'h',
    startDate: '2026-06-01',
  });
  await repos.habits.create({ name: 'Sleep quality', type: 'rating', startDate: '2026-06-01' });
  for (const d of eachDay({ from: '2026-06-01', to: TODAY }))
    await repos.entries.set(sleep.id, d, d < '2026-07-16' ? 7 : 6);
  const tag = await repos.tags.getOrCreate('moving');
  const move = await repos.journal.create({
    entryDate: '2026-08-02',
    title: 'Boxes everywhere',
    body: 'We moved into the flat on Larkspur Street today.',
    tagIds: [tag.id],
  });
  const platform = fakePlatform();
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  const runner = createAskRunner({
    repos,
    ai: platform.ai,
    queryClient,
    now: () => new Date(`${TODAY}T12:00:00`),
  });
  const steps: (AskStep | null)[] = [];
  runner.subscribe(() => {
    const step = runner.getSnapshot().run?.step ?? null;
    if (steps.at(-1) !== step) steps.push(step);
  });
  /** Resolves when the current run has ended. */
  const settled = () =>
    new Promise<void>((done) => {
      if (!runner.getSnapshot().run) return done();
      const stop = runner.subscribe(() => {
        if (!runner.getSnapshot().run) {
          stop();
          done();
        }
      });
    });
  const messages = async (chatId: string) => (await repos.aiChats.get(chatId))!.messages;
  const requestText = () => JSON.stringify(platform.aiRequests);
  afterEach(() => runner.dispose());
  return {
    ...ctx,
    platform,
    queryClient,
    invalidate,
    runner,
    steps,
    settled,
    messages,
    requestText,
    sleep,
    move,
  };
}

describe('ask runner (task 74.2, AI-6..13)', () => {
  it('answers a question: steps, facts as numbered sources, citations cleaned, saved with route and model', async () => {
    const w = await world();
    w.platform.aiRoutes.push(route({ type: 'habit', habits: ['sleep'] }));
    w.platform.aiAnswers.push('You slept 6 h a night lately [1], down from 7 h [1, 9].');
    const chatId = await w.runner.ask(null, '  How has my sleep been? ');
    expect(w.runner.getSnapshot().run).toMatchObject({ chatId, question: 'How has my sleep been?' });
    await w.settled();

    expect(w.steps).toEqual(['understanding', 'looking', 'writing', null]);
    const [q, a] = await w.messages(chatId);
    expect(q).toMatchObject({ role: 'user', content: 'How has my sleep been?' });
    expect(a).toMatchObject({
      role: 'assistant',
      kind: 'text',
      status: 'done',
      content: 'You slept 6 h a night lately [1], down from 7 h [1].',
      model: MODEL,
      route: { type: 'habit', habits: ['sleep'] },
      excerpts: [],
    });
    expect(a!.sources[0]).toEqual({
      n: 1,
      text: 'Sleep: averaged 6 h from Jul 16, 2026 to Aug 14, 2026 (30 logged days). Before that, from Jun 16, 2026 to Jul 15, 2026: 7 h.',
      link: `/habits/${w.sleep.id}#history`,
    });
    expect((await w.repos.aiChats.list())[0]!.title).toBe('How has my sleep been?');
    expect(w.invalidate).toHaveBeenLastCalledWith({ queryKey: ['ai', 'chats'] });
    // The answer prompt has the numbered facts; the route prompt the names.
    const [routed, chat] = w.platform.aiRequests;
    expect(routed!.op).toBe('route');
    expect(routed!.messages[0]!.content).toContain('Habits: Sleep, Sleep quality');
    expect(chat!.messages[0]!.content).toContain('[1] Sleep: averaged 6 h');
  });

  it('starts a period answer with its own line, and tells the model it is shown (AI-19)', async () => {
    const w = await world();
    const line = 'Aug 8, 2026 – Aug 9, 2026: Sleep averaged 6 h [1].';
    w.platform.aiRoutes.push(route({ type: 'period' }));
    w.platform.aiAnswers.push('\n\nA steady weekend [1].');
    const shown: string[] = [];
    w.runner.subscribe(() => shown.push(w.runner.getSnapshot().run?.text ?? ''));
    const chatId = await w.runner.ask(null, 'What did I do last weekend?');
    await w.settled();
    const a = (await w.messages(chatId))[1]!;
    expect(a).toMatchObject({ content: `${line}\n\nA steady weekend [1].`, status: 'done' });
    expect(a.sources[0]!.text).toMatch(/^Sleep: averaged 6 h from Aug 8, 2026 to Aug 9, 2026/);
    // On screen before the model has written anything.
    expect(shown.find(Boolean)).toBe(line);
    expect(w.platform.aiRequests.at(-1)!.messages.at(-1)!.content).toContain(line);
  });

  it('keeps the line when a period answer is stopped before the model writes', async () => {
    const w = await world();
    w.platform.aiRoutes.push(route({ type: 'period' }));
    w.platform.ai.chat.mockImplementationOnce(async () => {
      w.runner.stop();
      throw new AiError('cancelled');
    });
    const chatId = await w.runner.ask(null, 'What did I do last weekend?');
    await w.settled();
    expect((await w.messages(chatId))[1]).toMatchObject({
      content: 'Aug 8, 2026 – Aug 9, 2026: Sleep averaged 6 h [1].',
      status: 'stopped',
    });
  });

  it('has no line for a period without figures, or for other questions', async () => {
    const w = await world();
    w.platform.aiRoutes.push(route({ type: 'period' }), route({ type: 'habit', habits: ['Sleep'] }));
    w.platform.aiAnswers.push('Nothing was logged [1].', 'About 6 h [1].');
    const chatId = await w.runner.ask(null, 'What did I do in May?');
    await w.settled();
    await w.runner.ask(chatId, 'How is my sleep?');
    await w.settled();
    expect((await w.messages(chatId)).filter((m) => m.role === 'assistant').map((m) => m.content)).toEqual([
      'Nothing was logged [1].',
      'About 6 h [1].',
    ]);
    expect(w.requestText()).not.toContain('already see');
  });

  it('looks in the journal when the model takes a feeling for a period', async () => {
    const w = await world({ journalAccess: true });
    w.platform.aiRoutes.push(route({ type: 'period', words: ['moved'], period: { kind: 'all' } }));
    w.platform.aiAnswers.push('You moved on Aug 2 [1].');
    const chatId = await w.runner.ask(null, 'Times I felt moved');
    await w.settled();
    const a = (await w.messages(chatId))[1]!;
    expect(a).toMatchObject({ content: 'You moved on Aug 2 [1].', sources: [], route: { type: 'journal' } });
    expect(a.excerpts.map((x) => x.entryId)).toEqual([w.move.id]);
  });

  it('asks which record is meant, and answers once a button is chosen', async () => {
    const w = await world();
    w.platform.aiRoutes.push(route({ type: 'habit', habits: ['slee'] }));
    const chatId = await w.runner.ask(null, 'How is my slee?');
    await w.settled();
    const clarify = (await w.messages(chatId))[1]!;
    expect(clarify).toMatchObject({
      kind: 'clarify',
      content: 'Which habit do you mean: Sleep or Sleep quality?',
      options: [{ label: 'Sleep' }, { label: 'Sleep quality' }],
    });
    expect(w.platform.aiRequests.map((r) => r.op)).toEqual(['route']);

    w.platform.aiAnswers.push('Averaged 6 h [1].');
    await w.runner.choose(chatId, clarify.id, clarify.options[0]!);
    const after = await w.messages(chatId);
    expect(after.slice(2).map((m) => [m.role, m.content])).toEqual([
      ['user', 'Sleep'],
      ['assistant', 'Averaged 6 h [1].'],
    ]);
    // No second route: the choice carries on from the saved one.
    expect(w.platform.aiRequests.map((r) => r.op)).toEqual(['route', 'chat']);
    expect(after[3]!.sources[0]!.link).toBe(`/habits/${w.sleep.id}#history`);
  });

  it('retries a route once with the error, then says it didn’t understand', async () => {
    const w = await world();
    w.platform.aiRoutes.push('Sure!', route({ type: 'none' }));
    const chatId = await w.runner.ask(null, 'What is the weather?');
    await w.settled();
    expect(w.platform.aiRequests[1]!.messages.at(-1)!.content).toContain('The reply was not valid JSON.');
    expect((await w.messages(chatId))[1]).toMatchObject({ kind: 'notice', content: CANT_ANSWER_TEXT });

    w.platform.aiRoutes.push('nope', '{"type":"weather"}');
    await w.runner.ask(chatId, 'Again?');
    await w.settled();
    expect((await w.messages(chatId)).at(-1)).toMatchObject({
      kind: 'error',
      status: 'error',
      content: ERROR_TEXT.not_understood,
    });
  });

  it('stops: the part written so far is saved as stopped', async () => {
    const w = await world();
    w.platform.aiRoutes.push(route({ type: 'habit', habits: ['Sleep'] }));
    w.platform.aiAnswers.push('You slept less lately and then much more words follow here.');
    const stop = w.runner.subscribe(() => {
      if (w.runner.getSnapshot().run?.text.startsWith('You slept')) w.runner.stop();
    });
    const chatId = await w.runner.ask(null, 'Sleep?');
    await w.settled();
    stop();
    const a = (await w.messages(chatId))[1]!;
    expect(a.status).toBe('stopped');
    expect(a.content.startsWith('You slept')).toBe(true);
    expect(a.content.length).toBeLessThan(
      'You slept less lately and then much more words follow here.'.length,
    );
  });

  it('a stop before any word is written still saves a stopped reply', async () => {
    const w = await world();
    w.platform.aiRoutes.push(route({ type: 'habit', habits: ['Sleep'] }));
    const stop = w.runner.subscribe(() => {
      if (w.runner.getSnapshot().run?.step === 'looking') w.runner.stop();
    });
    const chatId = await w.runner.ask(null, 'Sleep?');
    await w.settled();
    stop();
    expect((await w.messages(chatId))[1]).toMatchObject({ kind: 'text', status: 'stopped', content: '' });
    expect(w.platform.aiRequests.map((r) => r.op)).toEqual(['route']);
  });

  it('a stop while routing cancels the request and saves a stopped reply, not an error', async () => {
    const w = await world();
    w.platform.aiRoutes.push(route({ type: 'habit', habits: ['Sleep'] }));
    // Stop once the route request is in flight.
    const routeCall = vi.mocked(w.platform.ai.route);
    routeCall.mockImplementationOnce((model, messages, schema, signal) => {
      const reply = routeCall(model, messages, schema, signal); // the fake's own, once this is used up
      w.runner.stop();
      return reply;
    });
    const chatId = await w.runner.ask(null, 'Sleep?');
    await w.settled();
    expect((await w.messages(chatId)).slice(1)).toMatchObject([
      { kind: 'text', status: 'stopped', content: '' },
    ]);
    expect(w.platform.aiRequests.map((r) => r.op)).toEqual(['route']);
  });

  it('shows AI-13’s errors, and Try again answers after the failed message without repeating the question', async () => {
    const w = await world();
    w.platform.aiError = new AiError('unreachable', 'Ollama can’t be reached');
    const chatId = await w.runner.ask(null, 'How has my sleep been?');
    await w.settled();
    const failed = (await w.messages(chatId))[1]!;
    expect(failed).toMatchObject({ kind: 'error', content: 'Couldn’t reach Ollama. Is it still running?' });

    w.platform.aiRoutes.push(route({ type: 'habit', habits: ['Sleep'] }));
    w.platform.aiError = null;
    w.platform.aiAnswers.push('Fine [1].');
    await w.runner.retry(chatId, failed.id);
    expect((await w.messages(chatId)).map((m) => [m.role, m.kind])).toEqual([
      ['user', 'text'],
      ['assistant', 'error'],
      ['assistant', 'text'],
    ]);

    w.platform.aiRoutes.push(route({ type: 'habit', habits: ['Sleep'] }));
    w.platform.aiAnswers.push('x');
    vi.mocked(w.platform.ai.chat).mockRejectedValueOnce(new AiError('timeout'));
    await w.runner.ask(chatId, 'And now?');
    await w.settled();
    expect((await w.messages(chatId)).at(-1)!.content).toBe(ERROR_TEXT.timeout);
  });

  it('uses earlier exchanges with their routes for a follow-up (AI-7)', async () => {
    const w = await world();
    w.platform.aiRoutes.push(
      route({ type: 'habit', habits: ['Sleep'] }),
      route({ type: 'habit', habits: ['Sleep'] }),
    );
    w.platform.aiAnswers.push('Down a bit [1].', 'Same [1].');
    const chatId = await w.runner.ask(null, 'How is my sleep?');
    await w.settled();
    await w.runner.ask(chatId, 'What about last year?');
    await w.settled();
    const second = w.platform.aiRequests[2]!.messages.map((m) => m.content);
    expect(second).toContain('How is my sleep?');
    expect(second).toContain(
      '{"type":"habit","habits":["Sleep"],"goals":[],"categories":[],"accounts":[],"words":[]}',
    );
    expect(second.at(-1)).toBe('What about last year?');
  });

  it('copes with the routes a small model gave in the live test', async () => {
    const w = await world();
    const all = { goals: ['Learn French'], categories: ['Groceries', 'Utilities'], accounts: [], words: [] };
    // Every name listed, no period: before, this asked about a habit called "Groceries".
    w.platform.aiRoutes.push(route({ type: 'habit', habits: ['Sleep', 'Mood', 'Groceries'], ...all }));
    w.platform.aiAnswers.push('Sleep went down [1].');
    const chatId = await w.runner.ask(null, 'How’s my sleep been?');
    await w.settled();
    const first = (await w.messages(chatId))[1]!;
    expect(first.kind).toBe('text');
    expect(first.route).toMatchObject({ habits: ['Sleep'], goals: [], categories: [] });
    expect(first.sources.every((x) => x.text.includes('Sleep') && !x.text.includes('Sleep quality'))).toBe(
      true,
    );

    // No period from the model: "last month" is read from the question.
    w.platform.aiRoutes.push(route({ type: 'money', habits: [], ...all }));
    await w.runner.ask(chatId, 'Where did my money go last month?');
    await w.settled();
    expect((await w.messages(chatId)).at(-1)!.route).toMatchObject({
      type: 'money',
      categories: [],
      period: { kind: 'range', from: '2026-07-01', to: '2026-07-31' },
    });
    // The route prompt lists the periods with their dates.
    expect(w.platform.aiRequests[0]!.messages[0]!.content).toContain(
      '"last month" = 2026-07-01 to 2026-07-31',
    );
  });

  it('uses the model’s dates for a range, and its own reading otherwise (AI-28)', async () => {
    const w = await world();
    const range = (from: string, to: string) => ({ kind: 'range' as const, from, to });
    let chatId: string | null = null;
    const periodFor = async (question: string, period?: RouteResult['period']) => {
      w.platform.aiRoutes.push(route({ type: 'period', ...(period && { period }) }));
      w.platform.aiAnswers.push('Fine.');
      chatId = await w.runner.ask(chatId, question);
      await w.settled();
      return ((await w.messages(chatId)).at(-1)!.route as RouteResult).period;
    };
    const since = 'What did I do since August 5?';
    const fromModel = range('2026-08-05', '2026-08-14');
    expect(await periodFor(since, fromModel)).toEqual(fromModel);
    // Nothing usable from the model: the whole month so far, as before.
    const month = range('2026-08-01', '2026-08-14');
    for (const bad of [
      undefined,
      { kind: 'all' as const },
      { kind: 'last_days' as const, days: 9 },
      range('2026-08-14', '2026-08-05'),
      range('2026-08-15', '2026-08-20'),
    ])
      expect(await periodFor(since, bad), JSON.stringify(bad)).toEqual(month);
    // A time on its own still wins over the model.
    expect(await periodFor('What did I do last month?', fromModel)).toEqual(
      range('2026-07-01', '2026-07-31'),
    );
  });

  it('answers one question at a time, and refuses empty ones', async () => {
    const w = await world();
    w.platform.aiRoutes.push(route({ type: 'none' }));
    const chatId = await w.runner.ask(null, 'Hello');
    await expect(w.runner.ask(chatId, 'Again')).rejects.toThrow('already being answered');
    await w.settled();
    await expect(w.runner.ask(chatId, '   ')).rejects.toThrow('Empty question');
    expect((await w.messages(chatId)).filter((m) => m.role === 'user')).toHaveLength(1);
  });

  it('ends quietly when the chat is deleted mid-answer', async () => {
    const w = await world();
    w.platform.aiRoutes.push(route({ type: 'habit', habits: ['Sleep'] }));
    w.platform.aiAnswers.push('A long answer that goes on and on.');
    const error = vi.spyOn(console, 'error');
    let removed = false;
    w.runner.subscribe(() => {
      const run = w.runner.getSnapshot().run;
      if (run?.text && !removed) {
        removed = true;
        void w.repos.aiChats.removeAll();
      }
    });
    await w.runner.ask(null, 'Sleep?');
    await w.settled();
    expect(error).not.toHaveBeenCalled();
    expect(await w.repos.aiChats.list()).toEqual([]);
  });

  it('closing the app stops the answer and saves it as stopped', async () => {
    const w = await world();
    w.platform.aiRoutes.push(route({ type: 'habit', habits: ['Sleep'] }));
    w.platform.aiAnswers.push('Words that keep coming for quite a while yet.');
    let closing: Promise<{ ok: boolean }> | null = null;
    w.runner.subscribe(() => {
      if (w.runner.getSnapshot().run?.text && !closing) closing = flushBeforeClose();
    });
    const chatId = await w.runner.ask(null, 'Sleep?');
    await w.settled();
    expect(await closing).toEqual({ ok: true });
    expect((await w.messages(chatId))[1]!.status).toBe('stopped');
  });

  it('cuts long questions for the chat title', () => {
    expect(chatTitle('x'.repeat(80))).toBe(`${'x'.repeat(59)}…`);
    expect(chatTitle('  Two   words ')).toBe('Two words');
  });
});

describe('journal privacy through a whole ask (NFR-52, AI-14..16)', () => {
  const WORDS = ['Larkspur', 'Boxes everywhere', 'moving'];
  const sent = (text: string) => WORDS.filter((x) => text.includes(x));

  it('with journal access off, no journal text, title or tag reaches any request', async () => {
    const w = await world({ journalAccess: false });
    w.platform.aiRoutes.push(
      route({ type: 'journal', words: ['moved'] }),
      route({ type: 'habit', habits: ['Sleep'], words: ['moved'] }),
    );
    w.platform.aiAnswers.push('Fine [1].');
    const chatId = await w.runner.ask(null, 'When did I write about the move?');
    await w.settled();
    expect((await w.messages(chatId))[1]).toMatchObject({ kind: 'notice', content: JOURNAL_OFF_TEXT });
    await w.runner.ask(chatId, 'And my sleep since we moved?');
    await w.settled();
    expect(w.platform.aiRequests.map((r) => r.op)).toEqual(['route', 'route', 'chat']);
    expect(sent(w.requestText())).toEqual([]);
  });

  it('with access on, an entry kept from the companion never reaches a request', async () => {
    const w = await world({ journalAccess: true });
    await w.repos.journal.setKeepFromAi(w.move.id, true);
    w.platform.aiRoutes.push(route({ type: 'journal', words: ['moved'] }));
    const chatId = await w.runner.ask(null, 'When did I write about the move?');
    await w.settled();
    expect((await w.messages(chatId))[1]).toMatchObject({ kind: 'notice', content: NO_JOURNAL_MATCH_TEXT });
    expect(sent(w.requestText())).toEqual([]);
  });

  it('saves excerpts only as excerpts, so keep and delete clear every copy of the text', async () => {
    for (const clear of ['keep', 'delete'] as const) {
      const w = await world({ journalAccess: true });
      w.platform.aiRoutes.push(route({ type: 'journal', words: ['moved'] }));
      w.platform.aiAnswers.push('You moved on Aug 2 [1].');
      const chatId = await w.runner.ask(null, 'When did I write about the move?');
      await w.settled();
      expect(sent(w.requestText())).toContain('Larkspur'); // access on: it was sent

      const answer = (await w.messages(chatId))[1]!;
      expect(answer.sources).toEqual([]);
      expect(answer.excerpts).toMatchObject([
        { n: 1, entryId: w.move.id, title: 'Boxes everywhere', available: true },
      ]);
      expect(answer.content).toBe('You moved on Aug 2 [1].');

      if (clear === 'keep') await w.repos.journal.setKeepFromAi(w.move.id, true);
      else await w.repos.journal.remove(w.move.id);
      const row = JSON.stringify(w.db.prepare('SELECT * FROM ai_messages WHERE id = ?').get(answer.id));
      const excerpt = JSON.stringify(w.db.prepare('SELECT * FROM ai_message_excerpts').all());
      expect(sent(row), clear).toEqual([]);
      expect(sent(excerpt), clear).toEqual([]);
      expect((await w.messages(chatId))[1]!.excerpts[0]!.available).toBe(false);
    }
  });
});

describe('errors name the chosen program (V1.4.2, task 81.4, AI-22)', () => {
  it('says which program, and has texts for the new kinds', () => {
    const e = (kind: ConstructorParameters<typeof AiError>[0]) => new AiError(kind);
    expect(errorText(e('unreachable'), 'ollama')).toBe('Couldn’t reach Ollama. Is it still running?');
    expect(errorText(e('unreachable'), 'llama_cpp')).toBe('Couldn’t reach llama.cpp. Is it still running?');
    expect(errorText(e('unreachable'), 'openai')).toBe(
      'Couldn’t reach your AI program. Is it still running?',
    );
    expect(errorText(e('needs_key'), 'llama_cpp')).toBe(
      'llama.cpp needs an access key. Add it in Settings → AI.',
    );
    expect(errorText(e('needs_key'), 'openai')).toBe(
      'Your AI program needs an access key. Add it in Settings → AI.',
    );
    expect(errorText(e('loading'), 'llama_cpp')).toBe('llama.cpp is loading a model. Try again in a moment.');
    expect(errorText(e('no_structured'), 'openai')).toBe(ERROR_TEXT.no_structured);
    expect(errorText(e('timeout'), 'llama_cpp')).toBe(ERROR_TEXT.timeout);
    // Anything else, or not an AiError at all: as if it couldn't be reached.
    expect(errorText(new Error('boom'), 'llama_cpp')).toBe('Couldn’t reach llama.cpp. Is it still running?');
  });

  it('a failed answer names the program in the settings', async () => {
    const w = await world();
    await w.repos.settings.set('ai.program', 'llama_cpp');
    await w.repos.settings.set('ai.port', 9931);
    w.platform.aiError = new AiError('needs_key');
    const chatId = await w.runner.ask(null, 'How has my sleep been?');
    await w.settled();
    expect((await w.messages(chatId))[1]).toMatchObject({
      kind: 'error',
      content: 'llama.cpp needs an access key. Add it in Settings → AI.',
    });
  });
});
