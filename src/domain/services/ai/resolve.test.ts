import {
  editDistance,
  focusRoute,
  journalRoute,
  mentions,
  resolve,
  resolvePeriod,
  type ResolveRecords,
} from './resolve';
import { routeResultSchema, type RouteResult } from './route';

const today = '2026-08-14'; // a Friday

const records: ResolveRecords = {
  habits: [
    { id: 'h-sleep', name: 'Sleep' },
    { id: 'h-sleepq', name: 'Sleep quality' },
    { id: 'h-run', name: 'Run' },
    { id: 'h-read', name: 'Reading', archived: true },
    { id: 'h-medit', name: 'Meditation' },
  ],
  goals: [{ id: 'g-marathon', name: 'Run a marathon' }],
  categories: [
    { id: 'c-food', name: 'Groceries' },
    { id: 'c-eat', name: 'Eating out' },
  ],
  accounts: [{ id: 'a-check', name: 'Checking' }],
};

const route = (r: Partial<RouteResult> & Pick<RouteResult, 'type'>) => routeResultSchema.parse(r);

describe('resolve: names (task 72.2, AI-9)', () => {
  it.each([
    ['sleep', 'h-sleep'], // exact, case ignored, beats "Sleep quality" starting with it
    ['  RUN ', 'h-run'],
    ['medit', 'h-medit'], // starts with
    ['quality', 'h-sleepq'], // contains
    ['my reading habit', 'h-read'], // the name inside the given words; archived included
    ['Meditaton', 'h-medit'], // one edit off, 5+ characters
  ])('“%s” is %s', (name, id) => {
    expect(resolve(route({ type: 'habit', habits: [name] }), records, today)).toMatchObject({
      ok: true,
      question: { habitIds: [id] },
    });
  });

  it('asks when several match equally well', () => {
    const two = { ...records, habits: [...records.habits, { id: 'h-sleep2', name: 'sleep' }] };
    expect(resolve(route({ type: 'habit', habits: ['Sleep'] }), two, today)).toEqual({
      ok: false,
      clarify: {
        kind: 'habits',
        name: 'Sleep',
        text: 'Which habit do you mean: Sleep or sleep?',
        options: [
          { id: 'h-sleep', label: 'Sleep' },
          { id: 'h-sleep2', label: 'sleep' },
        ],
      },
    });
    // "slee" starts both names: equally good, so it asks.
    expect(resolve(route({ type: 'habit', habits: ['slee'] }), records, today)).toMatchObject({
      ok: false,
      clarify: { text: 'Which habit do you mean: Sleep or Sleep quality?' },
    });
    // A better kind of match wins without asking: "e" starts "Eating out", only inside "Groceries".
    expect(resolve(route({ type: 'money', categories: ['e'] }), records, today)).toMatchObject({
      ok: true,
      question: { categoryIds: ['c-eat'] },
    });
  });

  it('offers the closest names when none match, or says so when nothing is close', () => {
    const near = resolve(route({ type: 'habit', habits: ['Rum'] }), records, today);
    expect(near).toMatchObject({
      ok: false,
      clarify: {
        text: 'I couldn’t find a habit called “Rum”. Did you mean:',
        options: [{ id: 'h-run', label: 'Run' }],
      },
    });
    const far = resolve(route({ type: 'goals', goals: ['jogging in the park'] }), records, today);
    expect(far).toEqual({
      ok: false,
      clarify: {
        kind: 'goals',
        name: 'jogging in the park',
        text: 'I couldn’t find a goal called “jogging in the park”.',
        options: [],
      },
    });
    // Archived records are offered with a label.
    const archived = resolve(route({ type: 'habit', habits: ['Readin'] }), records, today);
    expect(archived).toMatchObject({ ok: true, question: { habitIds: ['h-read'] } });
    const offered = resolve(
      route({ type: 'habit', habits: ['Rading'] }),
      { ...records, habits: [records.habits[3]!] },
      today,
    );
    expect(offered).toMatchObject({ ok: true, question: { habitIds: ['h-read'] } });
  });

  it('uses an earlier choice for that name, and stops at the first name in question', () => {
    const r = route({ type: 'habit', habits: ['slee', 'Rum'] });
    expect(resolve(r, records, today)).toMatchObject({ ok: false, clarify: { name: 'slee' } });
    const after = resolve(r, records, today, { habits: { slee: 'h-sleepq' } });
    expect(after).toMatchObject({ ok: false, clarify: { name: 'Rum' } });
    expect(resolve(r, records, today, { habits: { slee: 'h-sleepq', Rum: 'h-run' } })).toMatchObject({
      ok: true,
      question: { habitIds: ['h-sleepq', 'h-run'] },
    });
  });

  it('resolves every kind, without repeats, and cleans the journal words', () => {
    const r = resolve(
      route({
        type: 'money',
        habits: ['run', 'Run'],
        goals: ['marathon'],
        categories: ['groceries'],
        accounts: ['check'],
        words: [' move ', 'Move', '', 'boxes'],
      }),
      records,
      today,
    );
    expect(r).toEqual({
      ok: true,
      question: {
        type: 'money',
        habitIds: ['h-run'],
        goalIds: ['g-marathon'],
        categoryIds: ['c-food'],
        accountIds: ['a-check'],
        period: { from: '2026-08-01', to: today },
        words: ['move', 'boxes'],
      },
    });
  });
});

describe('resolve: periods (task 72.2)', () => {
  it.each([
    ['habit', { from: '2026-07-16', to: today }],
    ['what_changed', { from: '2026-05-17', to: today }],
    ['connections', { from: null, to: today }],
    ['goals', { from: today, to: today }],
    ['money', { from: '2026-08-01', to: today }],
    ['period', { from: '2026-08-08', to: today }],
    ['journal', { from: null, to: today }],
  ] as const)('%s defaults to %o', (type, period) => {
    expect(resolvePeriod(undefined, type, today)).toEqual(period);
  });

  it('counts back from today, and clamps ranges to today with from ≤ to', () => {
    expect(resolvePeriod({ kind: 'last_days', days: 1 }, 'habit', today)).toEqual({ from: today, to: today });
    expect(resolvePeriod({ kind: 'last_days', days: 7 }, 'habit', today)).toEqual({
      from: '2026-08-08',
      to: today,
    });
    expect(resolvePeriod({ kind: 'all' }, 'money', today)).toEqual({ from: null, to: today });
    expect(
      resolvePeriod({ kind: 'range', from: '2026-03-01', to: '2026-05-31' }, 'what_changed', today),
    ).toEqual({
      from: '2026-03-01',
      to: '2026-05-31',
    });
    // Reversed, running past today, or wholly in the future.
    expect(resolvePeriod({ kind: 'range', from: '2026-05-31', to: '2026-03-01' }, 'period', today)).toEqual({
      from: '2026-03-01',
      to: '2026-05-31',
    });
    expect(resolvePeriod({ kind: 'range', from: '2026-08-10', to: '2026-09-30' }, 'period', today)).toEqual({
      from: '2026-08-10',
      to: today,
    });
    expect(resolvePeriod({ kind: 'range', from: '2026-10-01', to: '2026-10-07' }, 'period', today)).toEqual({
      from: today,
      to: today,
    });
  });
});

describe('editDistance', () => {
  it.each([
    ['', '', 0],
    ['sleep', 'sleep', 0],
    ['seep', 'sleep', 1],
    ['kitten', 'sitting', 3],
    ['abc', '', 3],
  ])('%s → %s is %i', (a, b, d) => expect(editDistance(a, b)).toBe(d));
});

describe('focusRoute: keeping the model to the question (live test findings)', () => {
  const full = {
    habits: ['Sleep', 'Mood', 'Groceries', 'Utilities', 'Transport'],
    goals: ['Learn French'],
    categories: ['Groceries', 'Dining out', 'Housing'],
    accounts: ['Checking'],
  };

  it('keeps only the kinds the type uses, and only names the question mentions', () => {
    expect(focusRoute(route({ type: 'habit', ...full }), ['How’s my sleep been?'])).toMatchObject({
      habits: ['Sleep'],
      goals: [],
      categories: [],
      accounts: [],
    });
    expect(
      focusRoute(route({ type: 'goals', ...full, habits: ['Learn French'] }), [
        'Am I on track with my goals?',
      ]),
    ).toMatchObject({
      habits: [],
      goals: [],
    });
    expect(
      focusRoute(route({ type: 'money', ...full }), ['How much on dining out and groceries in my checking?']),
    ).toMatchObject({
      habits: [],
      categories: ['Groceries', 'Dining out'],
      accounts: ['Checking'],
    });
    expect(
      focusRoute(route({ type: 'what_changed', ...full }), ['What changed with my sleep?']),
    ).toMatchObject({ habits: [] });
  });

  it('counts the question a follow-up follows', () => {
    expect(
      focusRoute(route({ type: 'habit', ...full }), ['What about June?', 'How’s my sleep been?']),
    ).toMatchObject({
      habits: ['Sleep'],
    });
  });

  it.each([
    ['How is running going?', 'Run', true],
    ['How was my sleep’s quality', 'Sleep quality', true],
    ['How is my meditaton?', 'Meditation', true],
    ['What makes my mood better?', 'Mood', true],
    ['How are my goals?', 'Learn French', false],
  ])('“%s” mentions %s: %s', (q, name, yes) => expect(mentions([q], name)).toBe(yes));
});

describe('journalRoute: journal questions the model took for something else', () => {
  const made = (r: Partial<RouteResult>): RouteResult => ({
    type: 'period',
    habits: [],
    goals: [],
    categories: [],
    accounts: [],
    words: ['overwhelmed'],
    ...r,
  });
  const HABITS = ['Sleep', 'Coffee', 'Run'];

  it.each([
    ['Times I felt overwhelmed', made({ period: { kind: 'all' } })],
    ['When did I visit the sea?', made({ words: ['sea'] })],
    ['grief', made({ type: 'connections', words: ['grief'] })],
    ['times I was nervous', made({ type: 'what_changed', words: ['nervous'] })],
    // A period question may mention a habit's name in passing.
    ['When did I run into Alex?', made({ words: ['Alex'] })],
  ])('goes to the journal: %s', (q, r) =>
    expect(journalRoute(r, q, HABITS)).toEqual({
      type: 'journal',
      habits: [],
      goals: [],
      categories: [],
      accounts: [],
      words: r.words,
    }),
  );

  it.each([
    ['What did I do last weekend?', made({ words: [] })],
    ['How was the trip last weekend?', made({ words: ['trip'] })],
    ['What did I do Aug 5–9?', made({ words: ['do'] })],
    ['How was Monday?', made({ words: ['monday'] })],
    ['What changed this year?', made({ type: 'what_changed', words: ['changed'] })],
    ['What changed in my sleep?', made({ type: 'what_changed', words: ['sleep'] })],
    ['Does coffee affect my sleep?', made({ type: 'connections', words: ['coffee'] })],
    ['Where does my money go?', made({ type: 'money', words: ['money'] })],
    ['How is my mood?', made({ type: 'habit', words: ['mood'] })],
    ['What is the capital of France?', made({ type: 'none', words: ['France'] })],
  ])('stays as it is: %s', (q, r) => expect(journalRoute(r, q, HABITS)).toBe(r));
});
