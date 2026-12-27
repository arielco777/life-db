// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { UNCHECKED_NUMBERS_TEXT } from './Answer';
import { AskPage } from './AskPage';
import { exampleQuestions } from './examples';
import { fakePlatform } from '../../../tests/fakePlatform';
import type { setup } from '../../../tests/helpers';
import { renderWithApp } from '../../../tests/render';
import { CANT_ANSWER_TEXT, JOURNAL_OFF_TEXT, type AskRun, type AskRunner } from '@/app/askRunner';
import type { NewAiMessage } from '@/domain/repositories';
import type { Settings, UUID } from '@/domain/types';

type Ctx = Awaited<ReturnType<typeof setup>>;

/** A runner under the test's control: `show` sets the running answer. */
function handRunner() {
  let snapshot: { run: AskRun | null } = { run: null };
  const listeners = new Set<() => void>();
  return {
    ask: vi.fn(async (chatId: UUID | null, _question: string): Promise<UUID> => chatId ?? 'none'),
    choose: vi.fn(async () => {}),
    retry: vi.fn(async () => {}),
    stop: vi.fn(),
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getSnapshot: () => snapshot,
    show: (run: AskRun | null) =>
      act(() => {
        snapshot = { run };
        listeners.forEach((l) => l());
      }),
  } satisfies AskRunner & { show: unknown };
}

function Where() {
  return <output aria-label="path">{useLocation().pathname}</output>;
}
const path = () => screen.getByLabelText('path').textContent;

const READY = { 'ai.enabled': true, 'ai.model': 'qwen2.5:3b', 'ai.intro_seen': true } as const;

async function open(
  route: string | ((ctx: Ctx) => Promise<string>),
  settings: Partial<Settings> = READY,
  runner = handRunner(),
) {
  const platform = fakePlatform();
  platform.aiStatus = {
    running: true,
    version: '0.6.2',
    models: [{ name: 'qwen2.5:3b', sizeBytes: 1.9e9, kind: 'chat', digest: 'a' }],
  };
  let start = '';
  const app = await renderWithApp(
    async (ctx) => {
      for (const [k, v] of Object.entries(settings))
        await ctx.repos.settings.set(k as keyof Settings, v as never);
      start = typeof route === 'string' ? route : await route(ctx);
      return (
        <main className="page">
          <GoTo to={() => start} />
          <Routes>
            <Route path="/ask/:id?" element={<AskPage />} />
            <Route path="*" element={<p>Elsewhere</p>} />
          </Routes>
          <Where />
        </main>
      );
    },
    { route: '/start', platform, runner },
  );
  await screen.findByRole('heading', { name: 'Ask' });
  return { ...app, runner };
}

/** The chat's ID is only known once it's created, after the router has its first route. */
function GoTo({ to }: { to: () => string }) {
  const { pathname } = useLocation();
  return pathname === '/start' ? <Navigate to={to()} replace /> : null;
}

/** A chat with these messages; answers are finished with what's given beyond a new message. */
async function chat({ repos }: Ctx, title: string, ...messages: NewAiMessage[]): Promise<UUID> {
  const c = await repos.aiChats.create(title);
  for (const m of messages) await repos.aiChats.addMessage(c.id, m);
  return c.id;
}
const you = (content: string): NewAiMessage => ({ role: 'user', content });
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const box = () => screen.findByRole('textbox', { name: 'Your question' });

describe('Ask page (AI-5, AI-6)', () => {
  it('asks with Enter, opens the new chat, and Shift+Enter starts a new line', async () => {
    const app = await open('/ask');
    app.runner.ask.mockImplementation(async (_id, q) => (await app.repos.aiChats.create(q)).id);
    expect(await box()).toHaveFocus();
    expect(await button('Ask')).toBeDisabled();
    await app.user.type(await box(), '   {Enter}');
    expect(app.runner.ask).not.toHaveBeenCalled();

    await app.user.type(await box(), 'How did{Shift>}{Enter}{/Shift}I sleep?');
    await app.user.keyboard('{Enter}');
    expect(app.runner.ask).toHaveBeenCalledExactlyOnceWith(null, 'How did\nI sleep?');
    await waitFor(() => expect(path()).toMatch(/^\/ask\/[0-9a-f-]{36}$/));
    expect(await box()).toHaveValue('');
    expect(await box()).toHaveFocus();
  });

  it("doesn't send the Enter that confirms a word in an input method", async () => {
    const app = await open('/ask');
    fireEvent.change(await box(), { target: { value: 'にほん' } });
    fireEvent.keyDown(await box(), { key: 'Enter', isComposing: true });
    expect(app.runner.ask).not.toHaveBeenCalled();
  });

  it('keeps the question when it could not be asked', async () => {
    const app = await open('/ask');
    app.runner.ask.mockRejectedValue(new Error('disk full'));
    await app.user.type(await box(), 'How did I sleep?{Enter}');
    expect(await screen.findByText(/disk full/)).toBeInTheDocument();
    expect(await box()).toHaveValue('How did I sleep?');
  });

  it('shows the steps and the answer as it is written, and stops it', async () => {
    const app = await open(async (ctx) => `/ask/${await chat(ctx, 'Sleep', you('How did I sleep?'))}`);
    expect(await screen.findByRole('article', { name: 'You' })).toHaveTextContent('How did I sleep?');
    const run: AskRun = {
      chatId: path()!.slice('/ask/'.length),
      question: 'How did I sleep?',
      step: 'understanding',
      text: '',
      sources: [],
    };
    app.runner.show(run);
    expect(screen.getByText('Understanding your question…')).toHaveRole('status');
    app.runner.show({ ...run, step: 'looking' });
    expect(screen.getByText('Looking at your data…')).toBeInTheDocument();
    app.runner.show({
      ...run,
      step: 'writing',
      text: 'You slept 6.4 h [1].',
      sources: [{ n: 1, text: 'Sleep averaged 6.4 h', link: '/habits/h1#history' }],
    });
    const live = within(screen.getByRole('log')).getByRole('article', { name: 'Companion' });
    expect(live).toHaveTextContent('You slept 6.4 h [1].');
    expect(live).toHaveAttribute('aria-busy', 'true');

    // The box stays editable, but can't send.
    await app.user.type(await box(), 'And last year?{Enter}');
    expect(await box()).toHaveValue('And last year?');
    expect(app.runner.ask).not.toHaveBeenCalled();
    await app.user.click(await button('Stop'));
    expect(app.runner.stop).toHaveBeenCalledOnce();
    app.runner.show(null);
    expect(await button('Ask')).toBeEnabled();
  });

  it("another chat's answer isn't shown here, only linked", async () => {
    let other = '';
    const app = await open(async (ctx) => {
      other = await chat(ctx, 'Money', you('Where did it go?'));
      return `/ask/${await chat(ctx, 'Sleep', you('How did I sleep?'))}`;
    });
    await screen.findByRole('article', { name: 'You' });
    app.runner.show({ chatId: other, question: 'q', step: 'writing', text: 'Mostly food', sources: [] });
    expect(screen.queryByText('Mostly food')).not.toBeInTheDocument();
    await app.user.click(screen.getByRole('link', { name: 'another chat' }));
    expect(await screen.findByText('Mostly food')).toBeInTheDocument();
  });

  it('shows the status instead of the box when not ready; saved chats stay readable', async () => {
    const app = await open(async (ctx) => `/ask/${await chat(ctx, 'Sleep', you('How did I sleep?'))}`, {});
    expect(await screen.findByText('The AI companion is off.')).toBeInTheDocument();
    expect(await screen.findByText('How did I sleep?')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(app.platform.ai.status).not.toHaveBeenCalled();
    await app.user.click(screen.getByRole('link', { name: 'Settings → AI' }));
    expect(path()).toBe('/settings/ai');
  });

  it('says when a chat is gone', async () => {
    await open('/ask/nope');
    expect(await screen.findByText("This chat doesn't exist or was deleted.")).toBeInTheDocument();
  });

  it('the first-use note shows until used, and fits the journal setting (AI-4)', async () => {
    const app = await open('/ask', { ...READY, 'ai.intro_seen': false });
    const note = await screen.findByRole('complementary', { name: 'About the companion' });
    expect(note).toHaveTextContent(
      "Answers are written by a model running on your computer, from numbers Life DB works out. Nothing leaves this computer. The companion can't read your journal right now. You can let it in Settings → AI, and keep single entries private.",
    );
    await app.user.click(within(note).getByRole('button', { name: 'OK' }));
    await waitFor(() => expect(note).not.toBeInTheDocument());
    expect((await app.repos.settings.getAll())['ai.intro_seen']).toBe(true);
    app.unmount();

    await open('/ask', { ...READY, 'ai.intro_seen': false, 'ai.journal_access': true });
    expect(await screen.findByText(/^Answers are written/)).toHaveTextContent(/The companion can read your/);
    expect(screen.getByText(/Journal: on/)).toBeInTheDocument();
  });

  it('offers examples from the data there is, and asks one', async () => {
    const app = await open(async ({ repos }) => {
      await repos.habits.create({ name: 'Sleep', type: 'duration', startDate: '2026-08-01' });
      return '/ask';
    });
    const list = await screen.findByRole('list', { name: 'Example questions' });
    expect(
      within(list)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual([
      'How has Sleep been going?',
      'What changed in my life this year?',
      'What did I do last weekend?',
    ]);
    await app.user.click(await button('How has Sleep been going?'));
    expect(app.runner.ask).toHaveBeenCalledWith(null, 'How has Sleep been going?');
  });
});

it('works with the real runner: ask, notice, try again, answer', async () => {
  const platform = fakePlatform();
  platform.aiStatus = {
    running: true,
    version: '0.6.2',
    models: [{ name: 'qwen2.5:3b', sizeBytes: 1.9e9, kind: 'chat', digest: 'a' }],
  };
  const app = await renderWithApp(
    async ({ repos }) => {
      await repos.settings.set('ai.enabled', true);
      await repos.settings.set('ai.model', 'qwen2.5:3b');
      return (
        <Routes>
          <Route path="/ask/:id?" element={<AskPage />} />
        </Routes>
      );
    },
    { route: '/ask', platform },
  );
  await app.user.type(await box(), 'Hello{Enter}');
  expect(await screen.findByText(CANT_ANSWER_TEXT)).toBeInTheDocument();
  expect(screen.getByRole('article', { name: 'You' })).toHaveTextContent('Hello');
  expect(screen.getByRole('link', { name: 'Hello' })).toHaveAttribute('aria-current', 'page');

  platform.aiRoutes = ['not json', 'still not json'];
  await app.user.click(await button('Try again'));
  expect(await screen.findByText(/I didn’t understand that question/)).toBeInTheDocument();
  expect(screen.getAllByRole('article', { name: 'You' })).toHaveLength(1);
  expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
});

describe('exampleQuestions', () => {
  it('shows four, one per type, the most telling first', () => {
    const habit = (name: string, type: 'rating' | 'boolean', archivedAt?: string) => ({
      name,
      type,
      ...(archivedAt ? { archivedAt } : {}),
    });
    expect(
      exampleQuestions({
        habits: [habit('Old', 'rating', '2026-01-01'), habit('Run', 'boolean'), habit('Mood', 'rating')],
        goals: [{ status: 'active' }],
        accounts: [{ id: 'a' }],
        journal: true,
      }),
    ).toEqual([
      'How has Mood been going?',
      'Where did my money go last month?',
      'Am I on track with my goals?',
      'What makes Mood better?',
    ]);
    expect(
      exampleQuestions({ habits: [], goals: [{ status: 'completed' }], accounts: [], journal: false }),
    ).toHaveLength(2);
  });
});

describe('Answers (AI-12, AI-13, AI-16)', () => {
  /** A chat whose answer cites a fact and two journal entries, the second one kept later. */
  const cited = async (ctx: Ctx) => {
    const { repos } = ctx;
    const e1 = await repos.journal.create({ entryDate: '2026-08-10', title: 'Move', body: 'Boxes' });
    const e2 = await repos.journal.create({ entryDate: '2026-08-11', body: 'Secret' });
    const id = await chat(ctx, 'Sleep', you('How did I sleep?'));
    const m = await repos.aiChats.addMessage(id, { role: 'assistant', content: '' });
    await repos.aiChats.finishMessage(m.id, {
      content: 'Less than before [1, 2]. You moved [3]. Invented [9].',
      status: 'done',
      sources: [{ n: 1, text: 'Sleep averaged 6.4 h', link: '/habits/h1#history' }],
      excerpts: [
        { n: 2, entryId: e1.id, entryDate: '2026-08-10', title: 'Move', text: 'Boxes' },
        { n: 3, entryId: e2.id, entryDate: '2026-08-11', text: 'Secret' },
      ],
    });
    await repos.journal.setKeepFromAi(e2.id, true);
    return { id, e1 };
  };

  it('citations link to their page or entry; Based on lists everything given', async () => {
    let entry = '';
    const app = await open(async (ctx) => {
      const { id, e1 } = await cited(ctx);
      entry = e1.id;
      return `/ask/${id}`;
    });
    const answer = await screen.findByRole('article', { name: 'Companion' });
    expect(answer).toHaveTextContent(/^Less than before \[1, 2\]\. You moved \[3\]\. Invented\./);
    const fact = within(answer).getByRole('link', { name: 'source 1: Sleep averaged 6.4 h' });
    expect(fact).toHaveAttribute('href', '/habits/h1#history');
    const journal = within(answer).getByRole('link', { name: /^source 2: Journal, .*“Move”: Boxes$/ });
    expect(journal).toHaveAttribute('href', `/journal/${entry}`);
    // The entry kept from the companion since: no link, no words.
    expect(within(answer).queryByRole('link', { name: /^source 3/ })).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('Secret');

    const based = within(answer).getByText('Based on 3 sources');
    expect(based.closest('details')).not.toHaveAttribute('open');
    await app.user.click(based);
    const items = within(answer).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      '[1] Sleep averaged 6.4 h',
      expect.stringMatching(/^\[2\] Journal, .*, “Move”: Boxes$/),
      "[3] A journal entry that's no longer available",
    ]);
  });

  it('notes numbers the sources don’t contain, without changing the answer (AI-12)', async () => {
    await open(async (ctx) => {
      const e = await ctx.repos.journal.create({ entryDate: '2026-08-02', body: 'We moved.' });
      const id = await chat(ctx, 'Sleep', you('How did I sleep in the last 30 days?'));
      const answer = async (content: string) => {
        const m = await ctx.repos.aiChats.addMessage(id, { role: 'assistant', content: '' });
        await ctx.repos.aiChats.finishMessage(m.id, {
          content,
          status: 'done',
          sources: [{ n: 1, text: 'Sleep: averaged 6 h; 7.5 h in the 30 days before.', link: '/habits/h1' }],
          excerpts: [{ n: 2, entryId: e.id, entryDate: '2026-08-02', text: 'We moved.' }],
        });
      };
      await answer('About 6 h over 30 days, down from 7.5 h [1]. You moved on Aug 2, 2026 [2].');
      await ctx.repos.aiChats.addMessage(id, you('And before?'));
      await answer('Down from 7.1 h [1].');
      return `/ask/${id}`;
    });
    const [checked, invented] = await screen.findAllByRole('article', { name: 'Companion' });
    expect(checked).not.toHaveTextContent(UNCHECKED_NUMBERS_TEXT);
    expect(invented).toHaveTextContent(/^Down from 7\.1 h \[1\]\./);
    expect(invented).toHaveTextContent(UNCHECKED_NUMBERS_TEXT);
  });

  it('a clarify question offers its options once, as buttons', async () => {
    const options = [
      { label: 'Sleep', id: 'h1' },
      { label: 'Sleep quality', id: 'h2' },
    ];
    const ask: NewAiMessage = {
      role: 'assistant',
      kind: 'clarify',
      content: 'Which habit do you mean: Sleep or Sleep quality?',
      options,
    };
    const app = await open(
      async (ctx) => `/ask/${await chat(ctx, 'Sleep', you('Sleep?'), ask, you('Sleep'), ask)}`,
    );
    const buttons = await screen.findAllByRole('button', { name: 'Sleep quality' });
    // The first one was answered already.
    expect(buttons[0]).toBeDisabled();
    await waitFor(() => expect(buttons[1]).toBeEnabled());
    await app.user.click(buttons[1]!);
    expect(app.runner.choose).toHaveBeenCalledWith(path()!.slice(5), expect.any(String), options[1]);
  });

  it('errors and stopped answers can be tried again, only at the end of the chat', async () => {
    const app = await open(async (ctx) => {
      const id = await chat(
        ctx,
        'Sleep',
        you('Sleep?'),
        {
          role: 'assistant',
          kind: 'error',
          status: 'error',
          content: "Couldn't reach Ollama. Is it still running?",
        },
        you('Sleep?'),
        { role: 'assistant', content: 'You slept', status: 'stopped' },
      );
      return `/ask/${id}`;
    });
    expect(await screen.findByText("Couldn't reach Ollama. Is it still running?")).toBeInTheDocument();
    expect(screen.getByText('Stopped')).toBeInTheDocument();
    const again = screen.getAllByRole('button', { name: 'Try again' });
    expect(again).toHaveLength(1);
    await waitFor(() => expect(again[0]).toBeEnabled());
    await app.user.click(again[0]!);
    const { messages } = (await app.repos.aiChats.get(path()!.slice(5)))!;
    expect(app.runner.retry).toHaveBeenCalledWith(path()!.slice(5), messages[3]!.id);
  });

  it('the journal-off notice opens Settings → AI (AI-14)', async () => {
    const app = await open(async (ctx) => {
      const notice: NewAiMessage = { role: 'assistant', kind: 'notice', content: JOURNAL_OFF_TEXT };
      return `/ask/${await chat(ctx, 'Move', you('When did I move?'), notice)}`;
    });
    await app.user.click(await screen.findByRole('link', { name: 'Open settings' }));
    expect(path()).toBe('/settings/ai');
  });
});

describe('Chats (AI-8)', () => {
  const menu = async (user: Awaited<ReturnType<typeof open>>['user'], title: string, item: string) => {
    await user.click(await button(`${title}: more actions`));
    await user.click(screen.getByRole('button', { name: item }));
  };

  it('are listed newest first, renamed, and deleted after confirming', async () => {
    const app = await open(async (ctx) => {
      await chat(ctx, 'Older', you('a'));
      ctx.clock.advance();
      return `/ask/${await chat(ctx, 'Newer', you('b'))}`;
    });
    const list = screen.getByRole('complementary', { name: 'Chats' });
    await waitFor(() =>
      expect(
        within(list)
          .getAllByRole('link')
          .map((a) => a.textContent),
      ).toEqual(['Newer', 'Older']),
    );

    await menu(app.user, 'Older', 'Rename');
    const name = screen.getByRole('textbox', { name: 'Name' });
    expect(name).toHaveFocus();
    await app.user.clear(name);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await app.user.type(name, 'Last year{Enter}');
    expect(await within(list).findByRole('link', { name: 'Last year' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(path()).not.toBe('/ask');

    await menu(app.user, 'Newer', 'Delete');
    expect(await app.repos.aiChats.list()).toHaveLength(2);
    await app.user.click(await button('Delete chat'));
    // The open chat is gone, so the page starts a new one.
    await waitFor(() => expect(path()).toBe('/ask'));
    expect((await app.repos.aiChats.list()).map((c) => c.title)).toEqual(['Last year']);
  });

  it("can't be deleted while their answer is being written", async () => {
    const app = await open(async (ctx) => `/ask/${await chat(ctx, 'Sleep', you('a'))}`);
    app.runner.show({ chatId: path()!.slice(5), question: 'a', step: 'writing', text: '', sources: [] });
    await app.user.click(await button('Sleep: more actions'));
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Rename' })).toBeEnabled();
  });
});

it('passes axe: a new chat, a cited answer and an open menu (NFR-54)', async () => {
  const check = async () =>
    (await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })).violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' ')}`,
    );
  const app = await open(
    async (ctx) => {
      const id = await chat(ctx, 'Sleep', you('How did I sleep?'));
      const m = await ctx.repos.aiChats.addMessage(id, { role: 'assistant', content: '' });
      await ctx.repos.aiChats.finishMessage(m.id, {
        content: 'Badly [1].',
        status: 'stopped',
        sources: [{ n: 1, text: 'Sleep averaged 6.4 h', link: '/habits/h1' }],
      });
      return `/ask/${id}`;
    },
    { ...READY, 'ai.intro_seen': false },
  );
  await screen.findByRole('article', { name: 'Companion' });
  await box();
  await app.user.click(await button('Sleep: more actions'));
  expect(await check()).toEqual([]);
  await app.user.click(screen.getByRole('link', { name: 'New chat' }));
  await screen.findByRole('list', { name: 'Example questions' });
  expect(await check()).toEqual([]);
});
