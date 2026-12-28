import { connectAi, programName } from '@/features/ask/programs';
import type { QueryClient } from '@tanstack/react-query';
import type { Repositories } from '@/domain/repositories';
import { citedText, parseCitations } from '@/domain/services/ai/citations';
import { buildFacts, companionRepositories } from '@/domain/services/ai/facts';
import {
  answerMessages,
  lastExchanges,
  routeMessages,
  routeRetryMessages,
  type RouteNames,
} from '@/domain/services/ai/prompt';
import { leavesPeriodToModel, periodFromText, periodHints } from '@/domain/services/ai/periodText';
import {
  focusRoute,
  isUsableRange,
  journalRoute,
  resolve,
  type RecordKind,
  type ResolveRecords,
} from '@/domain/services/ai/resolve';
import { parseRoute, ROUTE_JSON_SCHEMA, type RouteResult } from '@/domain/services/ai/route';
import { logicalDateOf } from '@/domain/services/clock';
import { formatDate } from '@/domain/services/dateFormat';
import type { AiOption, AiSource, ISODate, UUID, AiProgram } from '@/domain/types';
import { companionJournal, companionTagDays, type CompanionExcerpt } from '@/features/ask/companionJournal';
import { factSources } from '@/features/ask/factText';
import { periodSummary, withSummary } from '@/features/ask/periodSummary';
import { AiError, type AiService } from '@/platform/PlatformService';
import { onAppClose } from './closeGuard';

/**
 * The ask pipeline (V1.4.0 design §4.7): a plain object created once beside the query client,
 * so an answer keeps streaming and is saved when the Ask page isn't open. The page reads it
 * with `useSyncExternalStore` (`AskRunnerProvider.tsx`).
 */

/** The progress steps (AI-6). */
export type AskStep = 'understanding' | 'looking' | 'writing';

export const STEP_TEXT: Record<AskStep, string> = {
  understanding: 'Understanding your question…',
  looking: 'Looking at your data…',
  writing: 'Writing…',
};

/** The run in progress: only in memory until it's saved with `finishMessage`. */
export interface AskRun {
  chatId: UUID;
  /** The user message just saved. */
  question: string;
  step: AskStep;
  /** The answer streamed so far, with citations cleaned as it grows. Starts with a period's line. */
  text: string;
  /**
   * Every numbered source given to the model, facts first, then journal excerpts, so `[n]`
   * matches during the run. Once saved, facts are in `message.sources` and excerpts only in
   * `message.excerpts` (they're cleared there when the entry is deleted or kept, AI-16).
   * Empty until the step is 'writing'.
   */
  sources: AiSource[];
}

export interface AskSnapshot {
  run: AskRun | null;
}

export interface AskRunner {
  /**
   * Saves the question, creating the chat when `chatId` is null, and runs it. Resolves with the
   * chat's ID once the question is saved; rejects if a run is already going (one at a time).
   */
  ask(chatId: UUID | null, question: string): Promise<UUID>;
  /**
   * A clarify message's button (AI-9): saves the option's label as the user's reply, then runs
   * the question with that record.
   */
  choose(chatId: UUID, clarifyMessageId: UUID, option: AiOption): Promise<void>;
  /**
   * *Try again* (AI-13) on an error, notice or stopped answer: answers that message's question
   * again. The earlier message stays; the new answer comes after it.
   */
  retry(chatId: UUID, messageId: UUID): Promise<void>;
  /** *Stop* (AI-6): the part written so far is saved as `stopped`. */
  stop(): void;
  subscribe(listener: () => void): () => void;
  getSnapshot(): AskSnapshot;
}

// ───────── Texts the runner saves (AI-10, AI-13, AI-14) ─────────

/** A question that fits no type (AI-10). */
export const CANT_ANSWER_TEXT =
  'I can’t answer that from your data yet. I can tell you about your habits, what changed, connections, goals, money, a day or period, or your journal.';

/** A journal question while journal access is off (AI-14); shown with *Open settings*. */
export const JOURNAL_OFF_TEXT = 'I can’t read your journal right now. You can let me in Settings → AI.';

/** AI-13's errors that name no program: a route the model got wrong twice, and a timeout. */
export const ERROR_TEXT = {
  not_understood: 'I didn’t understand that question. Try asking it another way.',
  timeout: 'The model is taking too long. A smaller model may be faster.',
  no_structured:
    'This model or program can’t give the structured answers Life DB needs. Try another model, or Ollama.',
} as const;

/** AI-13 and AI-22's errors that name the chosen program ("llama.cpp", "your AI program"). */
export const programErrorText = {
  unreachable: (name: string) => `Couldn’t reach ${name}. Is it still running?`,
  needs_key: (name: string) => `${capitalize(name)} needs an access key. Add it in Settings → AI.`,
  loading: (name: string) => `${capitalize(name)} is loading a model. Try again in a moment.`,
};

/** "your AI program" starts a sentence with a capital; "llama.cpp" keeps its own spelling. */
const capitalize = (s: string) => (s.startsWith('your ') ? `Y${s.slice(1)}` : s);

// ───────── The runner ─────────

/** What the runner needs; it splits `repos` so only `companionJournal` sees the journal (NFR-52). */
export interface AskRunnerDeps {
  repos: Repositories;
  ai: AiService;
  queryClient: QueryClient;
  now?: () => Date;
}

/** A new chat's title: its first question, cut to 60 characters (AI-8). */
export const CHAT_TITLE_CHARS = 60;
export const chatTitle = (question: string): string => {
  const t = question.trim().replace(/\s+/g, ' ');
  return t.length > CHAT_TITLE_CHARS ? `${t.slice(0, CHAT_TITLE_CHARS - 1)}…` : t;
};

/** A journal question with access on that found no entries. */
export const NO_JOURNAL_MATCH_TEXT = 'I couldn’t find anything in your journal about that.';

/** What a clarify message saves as its `route`, so a choice can carry on from it. */
interface PendingClarify {
  pending: RouteResult;
  chosen: Partial<Record<RecordKind, Record<string, UUID>>>;
  kind: RecordKind;
  name: string;
  question: string;
}

const isPending = (r: unknown): r is PendingClarify =>
  typeof r === 'object' && r !== null && 'pending' in r && 'question' in r;

/** The run ended without an answer to save: the chat was deleted meanwhile. */
const isChatGone = (e: unknown) => e instanceof Error && e.message === 'Chat not found';

/** What to say when answering failed, naming the program the question went to. */
export function errorText(e: unknown, program: AiProgram): string {
  const name = programName(program);
  if (e instanceof AiError)
    switch (e.kind) {
      case 'timeout':
        return ERROR_TEXT.timeout;
      case 'no_structured':
        return ERROR_TEXT.no_structured;
      case 'needs_key':
        return programErrorText.needs_key(name);
      case 'loading':
        return programErrorText.loading(name);
    }
  return programErrorText.unreachable(name);
}

/** `[n] Journal, date, "title": text` in the prompt and live sources; never saved (AI-16). */
const excerptSource = (x: CompanionExcerpt, n: number, fmt: (d: ISODate) => string): AiSource => ({
  n,
  text: `Journal, ${fmt(x.entryDate)}${x.title ? `, “${x.title}”` : ''}: ${x.text}`,
  link: `/journal/${x.entryId}`,
});

/**
 * The ask pipeline (design §4.7): save the question, route (one retry) and resolve, compute
 * facts and journal excerpts, stream the answer, save it. One run at a time; leaving the page
 * doesn't stop it. Closing the app stops it and saves what was written.
 */
export function createAskRunner({
  repos,
  ai,
  queryClient,
  now = () => new Date(),
}: AskRunnerDeps): AskRunner & {
  /** Unregisters the close hook (tests). */
  dispose(): void;
} {
  // The journal and search repositories go only to companionJournal and companionTagDays.
  const companion = companionRepositories(repos);
  const journalRepos = {
    journal: repos.journal,
    search: repos.search,
    journalChunks: repos.journalChunks,
  };

  let snapshot: AskSnapshot = { run: null };
  const listeners = new Set<() => void>();
  let busy = false;
  let controller: AbortController | null = null;
  let current: Promise<void> | null = null;
  /** The current run saved its reply (an answer, clarify, notice or error). */
  let replied = false;

  const publish = (run: AskRun | null) => {
    snapshot = { run };
    for (const l of listeners) l();
  };
  const update = (patch: Partial<AskRun>) => {
    if (snapshot.run) publish({ ...snapshot.run, ...patch });
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['ai', 'chats'] });

  const say = async (chatId: UUID, kind: 'notice' | 'error', content: string) => {
    replied = true;
    await companion.aiChats.addMessage(chatId, {
      role: 'assistant',
      kind,
      content,
      status: kind === 'error' ? 'error' : 'done',
    });
  };

  /** Claims the one run, or refuses. */
  const claim = () => {
    if (busy) throw new Error('A question is already being answered.');
    busy = true;
  };

  /** Runs `work` as the current run, then saves the end state and lets the page show it. */
  const start = (chatId: UUID, question: string, work: (signal: AbortSignal) => Promise<void>) => {
    controller = new AbortController();
    const signal = controller.signal;
    replied = false;
    publish({ chatId, question, step: 'understanding', text: '', sources: [] });
    current = (async () => {
      try {
        let stopped = false;
        try {
          await work(signal);
        } catch (e) {
          // A request cancelled by Stop is a stop, not an error (AI-6).
          stopped = signal.aborted || (e instanceof AiError && e.kind === 'cancelled');
          if (!stopped) throw e;
        }
        // Stopped before anything was written: still a reply, so the question gets Try again.
        if ((stopped || signal.aborted) && !replied)
          await companion.aiChats.addMessage(chatId, {
            role: 'assistant',
            kind: 'text',
            content: '',
            status: 'stopped',
          });
      } catch (e) {
        if (!isChatGone(e)) {
          console.error('Answering failed', e);
          const program = await companion.settings.get('ai.program').catch(() => 'ollama' as const);
          await say(chatId, 'error', errorText(e, program)).catch(() => {});
        }
      } finally {
        await refresh().catch(() => {});
        controller = null;
        busy = false;
        publish(null);
      }
    })();
    return current;
  };

  async function answer(
    chatId: UUID,
    question: string,
    signal: AbortSignal,
    from: { route: RouteResult; chosen: PendingClarify['chosen'] } | null,
  ) {
    const settings = await companion.settings.getAll();
    // The question goes to the program in the settings, even if Settings hasn't been opened.
    connectAi(ai, settings);
    const model = settings['ai.model'];
    const today = logicalDateOf(now(), settings.day_start_hour);
    const fmt = (d: ISODate) => formatDate(d, settings.date_format);
    const saved = await companion.aiChats.get(chatId);
    if (!saved) throw new Error('Chat not found');
    // Earlier exchanges, without the question just saved.
    const history = lastExchanges(saved.messages.slice(0, -1));

    const [habits, goals, categories, accounts] = await Promise.all([
      companion.habits.list({ includeArchived: true }),
      companion.goals.list(),
      companion.moneyCategories.list({ includeArchived: true }),
      companion.accounts.list({ includeArchived: true }),
    ]);
    const records: ResolveRecords = {
      habits: habits.map((h) => ({ id: h.id, name: h.name, archived: !!h.archivedAt })),
      goals: goals.map((g) => ({ id: g.id, name: g.title, archived: g.status !== 'active' })),
      categories: categories.filter((c) => c.kind === 'expense').map((c) => ({ id: c.id, name: c.name })),
      accounts: accounts.map((a) => ({ id: a.id, name: a.name })),
    };

    // 1. Understanding: the question as a route (one retry), then records and dates.
    let route = from?.route;
    if (!route) {
      const events = await companion.events.list();
      const names: RouteNames = {
        habits: records.habits.map((r) => r.name),
        goals: records.goals.map((r) => r.name),
        categories: records.categories.map((r) => r.name),
        accounts: records.accounts.map((r) => r.name),
        events: [...new Set(events.map((e) => e.name))],
        periods: periodHints(today, settings.week_start),
      };
      const messages = routeMessages(today, names, history, question);
      const first = await ai.route(model, messages, ROUTE_JSON_SCHEMA, signal);
      let parsed = parseRoute(first);
      if (!parsed.ok) {
        if (signal.aborted) return;
        parsed = parseRoute(
          await ai.route(model, routeRetryMessages(messages, first, parsed.error), ROUTE_JSON_SCHEMA, signal),
        );
      }
      if (signal.aborted) return;
      if (!parsed.ok) return say(chatId, 'error', ERROR_TEXT.not_understood);
      // Small models list every name they were shown and rarely give a period: keep the names
      // the question (or the one it follows up) mentions, and read a named period ourselves,
      // unless it's a range, which the model reads better (AI-28).
      route = focusRoute(parsed.route, [question, history.at(-1)?.question ?? '']);
      const named = periodFromText(question, today, settings.week_start);
      const fromModel = leavesPeriodToModel(question) && isUsableRange(route.period, today);
      if (named && !fromModel) route = { ...route, period: { kind: 'range', ...named } };
      else if (!named)
        route = journalRoute(
          route,
          question,
          records.habits.map((r) => r.name),
        );
    }
    const chosen = from?.chosen ?? {};
    const resolved = resolve(route, records, today, chosen);
    if (!resolved.ok) {
      const { clarify } = resolved;
      const kind = clarify.options.length ? 'clarify' : 'notice';
      replied = true;
      const msg = await companion.aiChats.addMessage(chatId, {
        role: 'assistant',
        kind,
        content: clarify.text,
        status: 'done',
        options: clarify.options,
      });
      const pending: PendingClarify = {
        pending: route,
        chosen,
        kind: clarify.kind,
        name: clarify.name,
        question,
      };
      await companion.aiChats.finishMessage(msg.id, {
        content: clarify.text,
        status: 'done',
        route: pending,
      });
      return;
    }
    const q = resolved.question;
    if (q.type === 'none') return say(chatId, 'notice', CANT_ANSWER_TEXT);
    if (q.type === 'journal' && !settings['ai.journal_access'])
      return say(chatId, 'notice', JOURNAL_OFF_TEXT);

    // 2. Looking: facts (no journal) and journal excerpts (companionJournal only).
    update({ step: 'looking' });
    const ctx = {
      today,
      weekStart: settings.week_start,
      dayStartHour: settings.day_start_hour,
      tagDays: companionTagDays(journalRepos, settings),
    };
    const [facts, excerpts] = await Promise.all([
      buildFacts(companion, q, ctx),
      companionJournal(journalRepos, settings, q, { ai, signal }),
    ]);
    if (signal.aborted) return;
    const factTexts = factSources(facts, { today, formatDate: fmt });
    const sources: AiSource[] = [
      ...factTexts.map((s, i) => ({ ...s, n: i + 1 })),
      ...excerpts.map((x, i) => excerptSource(x, factTexts.length + i + 1, fmt)),
    ];
    if (!sources.length)
      return say(chatId, 'notice', q.type === 'journal' ? NO_JOURNAL_MATCH_TEXT : CANT_ANSWER_TEXT);

    // 3. Writing: a period answer starts with Life DB's own line (AI-19), then the model's text
    // streams in after it, its citations cleaned as it grows.
    const summary = q.type === 'period' ? periodSummary(facts, { today, formatDate: fmt }) : null;
    const shown = (text: string, streaming = false) =>
      summary ? withSummary(summary.text, text, { streaming }) : text;
    update({ step: 'writing', sources, text: shown('') });
    let raw = '';
    let status: 'done' | 'stopped' = 'done';
    const prompt = answerMessages(
      factTexts.map((s) => s.text),
      excerpts.map((x) => ({ date: fmt(x.entryDate), ...(x.title ? { title: x.title } : {}), text: x.text })),
      history,
      question,
      summary?.text,
    );
    try {
      await ai.chat(
        model,
        prompt,
        (token) => {
          raw += token;
          update({ text: shown(citedText(parseCitations(raw, sources.length, { streaming: true })), true) });
        },
        signal,
      );
    } catch (e) {
      if (!(e instanceof AiError && e.kind === 'cancelled') && !signal.aborted) throw e;
      status = 'stopped';
    }
    if (signal.aborted) status = 'stopped';

    // 4. Saving: facts in `sources`, journal excerpts only in `excerpts` (AI-16).
    const content = shown(citedText(parseCitations(raw, sources.length)).trim());
    replied = true;
    const msg = await companion.aiChats.addMessage(chatId, {
      role: 'assistant',
      kind: 'text',
      content,
      status,
    });
    await companion.aiChats.finishMessage(msg.id, {
      content,
      status,
      sources: sources.slice(0, factTexts.length),
      excerpts: excerpts.map((x, i) => ({
        n: factTexts.length + i + 1,
        entryId: x.entryId,
        entryDate: x.entryDate,
        ...(x.title ? { title: x.title } : {}),
        text: x.text,
      })),
      route,
      model,
    });
  }

  const unregister = onAppClose(async () => {
    if (!current) return;
    controller?.abort();
    await current;
  });

  return {
    async ask(chatId, question) {
      const text = question.trim();
      if (!text) throw new Error('Empty question');
      claim();
      let id: UUID;
      try {
        id = chatId ?? (await companion.aiChats.create(chatTitle(text))).id;
        await companion.aiChats.addMessage(id, { role: 'user', content: text });
      } catch (e) {
        busy = false;
        throw e;
      }
      void start(id, text, (signal) => answer(id, text, signal, null));
      return id;
    },

    async choose(chatId, clarifyMessageId, option) {
      claim();
      let pending: PendingClarify;
      try {
        const saved = await companion.aiChats.get(chatId);
        const msg = saved?.messages.find((m) => m.id === clarifyMessageId);
        if (!msg || !isPending(msg.route)) throw new Error('That choice is no longer available.');
        pending = msg.route;
        const label = option.label.replace(/ \(archived\)$/, '');
        await companion.aiChats.addMessage(chatId, { role: 'user', content: label });
      } catch (e) {
        busy = false;
        throw e;
      }
      const chosen = {
        ...pending.chosen,
        [pending.kind]: { ...pending.chosen[pending.kind], [pending.name]: option.id },
      };
      await start(chatId, pending.question, (signal) =>
        answer(chatId, pending.question, signal, { route: pending.pending, chosen }),
      );
    },

    async retry(chatId, messageId) {
      claim();
      let question: string;
      let from: { route: RouteResult; chosen: PendingClarify['chosen'] } | null = null;
      try {
        const saved = await companion.aiChats.get(chatId);
        const messages = saved?.messages ?? [];
        const at = messages.findIndex((m) => m.id === messageId);
        const asked = messages.slice(0, at).findLastIndex((m) => m.role === 'user');
        if (at < 0 || asked < 0) throw new Error('There’s no question to try again.');
        // A clarify choice: carry on from the clarify it answered, with the choice made.
        const before = messages[asked - 1];
        if (before?.kind === 'clarify' && isPending(before.route)) {
          const p = before.route;
          const option = before.options.find(
            (o) => o.label.replace(/ \(archived\)$/, '') === messages[asked]!.content,
          );
          question = p.question;
          if (option)
            from = {
              route: p.pending,
              chosen: { ...p.chosen, [p.kind]: { ...p.chosen[p.kind], [p.name]: option.id } },
            };
        } else question = messages[asked]!.content;
      } catch (e) {
        busy = false;
        throw e;
      }
      await start(chatId, question, (signal) => answer(chatId, question, signal, from));
    },

    stop() {
      controller?.abort();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    dispose: unregister,
  };
}
