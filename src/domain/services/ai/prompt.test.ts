import {
  answerMessages,
  lastExchanges,
  numberedSources,
  routeMessages,
  routeRetryMessages,
  type RouteNames,
} from './prompt';
import type { AiMessage } from '../../types';

const names: RouteNames = {
  habits: ['Sleep', 'Run'],
  goals: ['Run a marathon'],
  categories: ['Groceries'],
  accounts: ['Checking'],
  events: ['New job'],
};

let seq = 0;
const msg = (m: Partial<AiMessage> & Pick<AiMessage, 'role' | 'content'>): AiMessage => ({
  id: `m${++seq}`,
  chatId: 'c1',
  seq,
  kind: 'text',
  status: 'done',
  sources: [],
  excerpts: [],
  options: [],
  createdAt: '',
  updatedAt: '',
  ...m,
});

describe('the route prompt (task 72.1, AI-7, AI-9)', () => {
  it('gives today, the types with examples and the user’s names, then the question', () => {
    const [system, question] = routeMessages('2026-08-14', names, [], 'How’s my sleep?');
    expect(system!.role).toBe('system');
    expect(system!.content).toContain('Today is Friday, 2026-08-14.');
    for (const type of [
      'habit',
      'what_changed',
      'connections',
      'goals',
      'money',
      'period',
      'journal',
      'none',
    ])
      expect(system!.content).toContain(`"${type}"`);
    expect(system!.content).toContain('Habits: Sleep, Run');
    expect(system!.content).not.toContain('tags');
    expect(system!.content).toContain('Output only the JSON object');
    expect(question).toEqual({ role: 'user', content: 'How’s my sleep?' });
    expect(routeMessages('2026-08-14', { ...names, accounts: [] }, [], 'x')[0]!.content).toContain(
      'Accounts: (none)',
    );
  });

  it('carries the last 3 exchanges, with each route and the answer cut to 300 characters', () => {
    const history = [1, 2, 3, 4].map((i) => ({
      question: `Question ${i}`,
      answer: `${'a'.repeat(400)}${i}`,
      route: { type: 'habit', habits: [`H${i}`] },
    }));
    const messages = routeMessages('2026-08-14', names, history, 'What about last year?');
    const text = messages.map((m) => m.content).join('\n');
    expect(text).not.toContain('Question 1');
    expect(text).toContain('Question 2');
    expect(text).toContain('{"type":"habit","habits":["H4"]}');
    const cutAnswer = messages.find((m) => m.content.startsWith('(You answered:'))!.content;
    expect(cutAnswer).toBe(`(You answered: ${'a'.repeat(299)}…)`);
    expect(messages.at(-1)).toEqual({ role: 'user', content: 'What about last year?' });
  });

  it('retries once with the bad reply and the reason', () => {
    const first = routeMessages('2026-08-14', names, [], 'Hi');
    const retry = routeRetryMessages(first, 'Sure! Here you go', 'The reply was not valid JSON.');
    expect(retry.slice(0, first.length)).toEqual(first);
    expect(retry.at(-2)).toEqual({ role: 'assistant', content: 'Sure! Here you go' });
    expect(retry.at(-1)!.content).toContain('The reply was not valid JSON.');
  });
});

describe('the answer prompt (task 72.5, AI-12)', () => {
  it('sends questions about feelings to the journal', () => {
    const text = routeMessages(
      '2026-08-14',
      { habits: [], goals: [], categories: [], accounts: [], events: [] },
      [],
      'When did I feel lonely?',
    )[0]!.content;
    expect(text).toContain('when they felt, thought or experienced something');
    expect(text).toMatch(/"When did I feel anxious\?" → \{"type":"journal",.*"words":\["anxious"\]\}/);
  });

  it('numbers facts first, then journal excerpts, and states the rules', () => {
    const facts = [
      'Sleep: 6.4 h a night in the last 30 days, down from 7.1 h',
      'Life event: New job, since Nov 3',
    ];
    const excerpts = [
      { date: 'Nov 4, 2026', title: 'First day', text: 'Tired but happy' },
      { date: 'Nov 9, 2026', text: 'Long week' },
    ];
    expect(numberedSources(facts, excerpts)).toEqual([
      '[1] Sleep: 6.4 h a night in the last 30 days, down from 7.1 h',
      '[2] Life event: New job, since Nov 3',
      '[3] Journal, Nov 4, 2026, “First day”: Tired but happy',
      '[4] Journal, Nov 9, 2026: Long week',
    ]);
    const [system, question] = answerMessages(facts, excerpts, [], 'How’s my sleep?');
    expect(system!.content).toContain('Put [n] after each sentence that uses source n, like this:');
    expect(system!.content).toContain('Use dates exactly as the sources write them.');
    expect(system!.content).toContain('[4] Journal, Nov 9, 2026: Long week');
    expect(question).toEqual({ role: 'user', content: 'How’s my sleep?' });
  });

  it('includes the last 3 exchanges in full', () => {
    const history = [1, 2, 3, 4].map((i) => ({ question: `Q${i}`, answer: `A${i}` }));
    const messages = answerMessages([], [], history, 'And now?');
    expect(messages.slice(1).map((m) => m.content)).toEqual(['Q2', 'A2', 'Q3', 'A3', 'Q4', 'A4', 'And now?']);
  });
});

describe('lastExchanges (AI-7)', () => {
  it('pairs each question with its answer, skipping clarify, notices and errors', () => {
    const messages = [
      msg({ role: 'user', content: 'How is jogging?' }),
      msg({ role: 'assistant', kind: 'clarify', content: 'Which habit?' }),
      msg({ role: 'user', content: 'Run' }),
      msg({ role: 'assistant', content: 'You ran 3 times [1].', route: { type: 'habit' } }),
      msg({ role: 'user', content: 'And the weather?' }),
      msg({ role: 'assistant', kind: 'notice', content: 'I can’t answer that.' }),
      msg({ role: 'user', content: 'Sleep?' }),
      msg({ role: 'assistant', content: 'You slept', status: 'stopped' }),
      msg({ role: 'user', content: 'Money?' }),
      msg({ role: 'assistant', content: '', status: 'error' }),
    ];
    expect(lastExchanges(messages)).toEqual([
      { question: 'Run', answer: 'You ran 3 times [1].', route: { type: 'habit' } },
      { question: 'Sleep?', answer: 'You slept', route: undefined },
    ]);
    expect(lastExchanges(messages, 1)).toHaveLength(1);
  });
});
