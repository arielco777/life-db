import { weekdayOf } from '../dates';
import type { AiChatMessage, AiMessage, ISODate } from '../../types';

/** One earlier question and its answer, for follow-ups (AI-7). */
export interface Exchange {
  question: string;
  answer: string;
  /** The answer's resolved route, as saved, so "What about last year?" keeps the subject. */
  route?: unknown;
}

/** Follow-ups use this many earlier exchanges (AI-7), so small models' context stays small. */
export const HISTORY_EXCHANGES = 3;
/** Earlier answers are cut to this length in the route prompt (design §4.1). */
export const HISTORY_ANSWER_CHARS = 300;

const WEEKDAY_NAMES = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
} as const;

/**
 * The last `HISTORY_EXCHANGES` questions of a chat with their answers. A question counts only
 * once it has an answer (done or stopped); clarify messages, notices and errors are skipped.
 */
export function lastExchanges(messages: readonly AiMessage[], n = HISTORY_EXCHANGES): Exchange[] {
  const out: Exchange[] = [];
  let question: string | null = null;
  for (const m of messages) {
    if (m.role === 'user') question = m.content;
    else if (question !== null && m.kind === 'text' && m.status !== 'error' && m.content) {
      out.push({ question, answer: m.content, route: m.route });
      question = null;
    }
  }
  return out.slice(-n);
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/**
 * The names the model may use. Names only: no journal text, notes or values (design §4.1).
 * No tag names either: a tag can name what an entry kept from the companion is about (AI-15),
 * and the model doesn't need them to pick search words.
 */
export interface RouteNames {
  habits: string[];
  goals: string[];
  categories: string[];
  accounts: string[];
  events: string[];
  /** Period phrases with their dates (`periodHints`), for the model to copy. */
  periods?: string[];
}

const list = (label: string, names: string[]) => `${label}: ${names.length ? names.join(', ') : '(none)'}`;

/** The system message for routing (design §4.1). */
export function routeSystemMessage(today: ISODate, names: RouteNames): string {
  return [
    'You turn a question about the user’s own life data into JSON. Output only the JSON object, nothing else.',
    '',
    'Pick "type":',
    '- "habit": how a habit has been going. Example: "How’s my sleep been?" → {"type":"habit","habits":["Sleep"],"goals":[],"categories":[],"accounts":[],"words":[]}',
    '- "what_changed": what changed over a period. Example: "What changed this year?" → {"type":"what_changed","habits":[],"goals":[],"categories":[],"accounts":[],"words":[],"period":{"kind":"range","from":"<this year’s first day>","to":"<today>"}}',
    '- "connections": what goes with a habit doing better or worse. Example: "What makes my mood better?" → {"type":"connections","habits":["Mood"],"goals":[],"categories":[],"accounts":[],"words":[]}',
    '- "goals": progress and pace of goals. Example: "Am I on track with my goals?" → {"type":"goals","habits":[],"goals":[],"categories":[],"accounts":[],"words":[]}',
    '- "money": spending, income, budgets, accounts, net worth. Example: "Where did my money go last month?" → {"type":"money","habits":[],"goals":[],"categories":[],"accounts":[],"words":[],"period":{"kind":"range","from":"<last month’s first day>","to":"<last month’s last day>"}}',
    '- "period": what the user did on a day or in a period. Example: "What did I do last weekend?" → {"type":"period","habits":[],"goals":[],"categories":[],"accounts":[],"words":[],"period":{"kind":"range","from":"<Saturday>","to":"<Sunday>"}}',
    '- "journal": what the user wrote, and when they felt, thought or experienced something. Example: "When did I feel anxious?" → {"type":"journal","habits":[],"goals":[],"categories":[],"accounts":[],"words":["anxious"]}. Example: "When did I write about the move?" → {"type":"journal","habits":[],"goals":[],"categories":[],"accounts":[],"words":["move"]}',
    '- "none": anything else.',
    '',
    'Only put a name in a list when the question itself names it. Most questions name one thing or nothing: then the other lists stay empty. Use names exactly as listed below.',
    'A follow-up such as "What about June?" keeps the previous question’s type and names, and changes only what it asks about.',
    '"period": include it whenever the question names a time, with dates copied from the list below: {"kind":"range","from":"YYYY-MM-DD","to":"YYYY-MM-DD"}, {"kind":"last_days","days":N} or {"kind":"all"}.',
    '"words": a few words to search the journal for, only for questions about something written.',
    `Today is ${WEEKDAY_NAMES[weekdayOf(today)]}, ${today}.`,
    '',
    list('Habits', names.habits),
    list('Goals', names.goals),
    list('Spending categories', names.categories),
    list('Accounts', names.accounts),
    list('Life events', names.events),
    ...(names.periods?.length ? ['', 'Periods:', ...names.periods] : []),
  ].join('\n');
}

/**
 * The route prompt: the system message, the last exchanges (answers cut, each with its route
 * so a follow-up keeps the subject), then the question (AI-7, AI-9).
 */
export function routeMessages(
  today: ISODate,
  names: RouteNames,
  history: readonly Exchange[],
  question: string,
): AiChatMessage[] {
  const messages: AiChatMessage[] = [{ role: 'system', content: routeSystemMessage(today, names) }];
  for (const x of history.slice(-HISTORY_EXCHANGES)) {
    messages.push({ role: 'user', content: x.question });
    messages.push({
      role: 'assistant',
      content: x.route === undefined ? '{"type":"none"}' : JSON.stringify(x.route),
    });
    // The answer itself, cut: enough for "and what about…" without filling the context.
    messages.push({ role: 'user', content: `(You answered: ${cut(x.answer, HISTORY_ANSWER_CHARS)})` });
    messages.push({ role: 'assistant', content: 'OK' });
  }
  messages.push({ role: 'user', content: question });
  return messages;
}

/** The one retry: the bad reply and what was wrong with it, then the same request (design §4.1). */
export function routeRetryMessages(
  first: readonly AiChatMessage[],
  badReply: string,
  error: string,
): AiChatMessage[] {
  return [
    ...first,
    { role: 'assistant', content: badReply },
    {
      role: 'user',
      content: `That wasn’t usable (${error}). Reply again with only the JSON object for my last question.`,
    },
  ];
}

/** A journal excerpt as given to the model. `date` is already formatted for reading. */
export interface PromptExcerpt {
  date: string;
  title?: string;
  text: string;
}

const ANSWER_RULES = [
  'You are a companion in Life DB, a private notebook app. Answer the user’s question about their own data.',
  'Rules:',
  '- Answer only from the numbered sources below, in a few short paragraphs.',
  '- Put [n] after each sentence that uses source n, like this: “The garden had more roses this year [1], and fewer weeds [2].” Write only the number in brackets.',
  '- Never add numbers that aren’t in the sources. Use dates exactly as the sources write them.',
  '- If the sources don’t answer the question, say so.',
  '- Talk to the user as “you”.',
].join('\n');

/**
 * Numbered sources: facts first (1…k), then journal excerpts (k+1…), in the order given, so
 * citation n means the same thing here, in *Based on* and in the saved message (AI-12).
 */
export function numberedSources(facts: readonly string[], excerpts: readonly PromptExcerpt[]): string[] {
  return [
    ...facts.map((f, i) => `[${i + 1}] ${f}`),
    ...excerpts.map(
      (x, i) => `[${facts.length + i + 1}] Journal, ${x.date}${x.title ? `, “${x.title}”` : ''}: ${x.text}`,
    ),
  ];
}

/**
 * The answer prompt (design §4.4): rules and sources, the last exchanges, then the question.
 * `shown` is a line the user already sees above the answer (AI-19), so it isn't repeated.
 */
export function answerMessages(
  facts: readonly string[],
  excerpts: readonly PromptExcerpt[],
  history: readonly Exchange[],
  question: string,
  shown?: string,
): AiChatMessage[] {
  const sources = numberedSources(facts, excerpts);
  const messages: AiChatMessage[] = [
    { role: 'system', content: `${ANSWER_RULES}\n\nSources:\n${sources.join('\n')}` },
  ];
  for (const x of history.slice(-HISTORY_EXCHANGES)) {
    messages.push({ role: 'user', content: x.question });
    messages.push({ role: 'assistant', content: x.answer });
  }
  // With the question rather than the rules: small models follow it better there.
  const note = shown
    ? `\n\n(The user can already see this above your answer: “${shown}” Don’t repeat those figures or dates. In one or two sentences, say what else the sources show, or what stands out.)`
    : '';
  messages.push({ role: 'user', content: question + note });
  return messages;
}
