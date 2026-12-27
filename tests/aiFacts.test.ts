import { setup } from './helpers';
import {
  buildFacts,
  companionRepositories,
  MAX_FACTS,
  type Fact,
  type FactContext,
} from '@/domain/services/ai/facts';
import type { ResolvedQuestion } from '@/domain/services/ai/resolve';
import { strongestConnections } from '@/domain/services/connections';
import { eachDay, weekdayOf } from '@/domain/services/dates';
import { measureOf } from '@/domain/services/measure';
import { paceOf } from '@/domain/services/pace';
import { valuesByHabit } from '@/domain/services/targets';
import { trendOf } from '@/domain/services/trends';
import { formatDate } from '@/domain/services/dateFormat';
import { companionTagDays } from '@/features/ask/companionJournal';
import { factSources, factText } from '@/features/ask/factText';

const TODAY = '2026-08-14';
const fmt = (d: string) => formatDate(d);
const textCtx = { today: TODAY, formatDate: fmt };

const question = (q: Partial<ResolvedQuestion> & Pick<ResolvedQuestion, 'type'>): ResolvedQuestion => ({
  habitIds: [],
  goalIds: [],
  categoryIds: [],
  accountIds: [],
  period: { from: null, to: TODAY },
  words: [],
  ...q,
});

/** A life with every kind of data, built through the repositories as the app does. */
async function world({ journalAccess = true } = {}) {
  const ctx = await setup(`${TODAY}T12:00:00`);
  const { repos } = ctx;
  const sleep = await repos.habits.create({
    name: 'Sleep',
    type: 'number',
    unit: 'h',
    startDate: '2026-01-01',
  });
  const exercise = await repos.habits.create({ name: 'Exercise', type: 'boolean', startDate: '2026-01-01' });
  const mood = await repos.habits.create({
    name: 'Mood',
    type: 'rating',
    ratingScale: { min: 1, max: 10 },
    startDate: '2026-01-01',
  });
  const run = await repos.habits.create({ name: 'Run', type: 'boolean', startDate: '2026-08-10' });
  let i = 0;
  for (const d of eachDay({ from: '2026-01-01', to: TODAY })) {
    const odd = i++ % 2 === 1;
    await repos.entries.set(sleep.id, d, d < '2026-07-16' ? 7 : 6);
    await repos.entries.set(exercise.id, d, odd ? 1 : 0);
    await repos.entries.set(mood.id, d, odd ? 8 : 5);
  }
  await repos.entries.set(run.id, '2026-08-12', 1);

  const job = await repos.events.create({ name: 'New job', startDate: '2026-07-16' });
  const trip = await repos.events.create({
    name: 'Beach trip',
    startDate: '2026-08-08',
    endDate: '2026-08-09',
  });
  const books = await repos.goals.create({
    title: 'Read 20 books',
    progressMode: 'numeric',
    progressCurrent: 7,
    progressTarget: 20,
    progressUnit: 'books',
    startDate: '2026-01-01',
    targetDate: '2026-12-31',
  });
  const french = await repos.goals.create({
    title: 'Learn French',
    progressMode: 'manual',
    progressManual: 30,
  });

  const checking = await repos.accounts.create({
    name: 'Checking',
    kind: 'checking',
    openingBalanceCents: 100_000,
    openingDate: '2026-06-01',
  });
  // The database starts with default categories: use them where they exist.
  const existing = await repos.moneyCategories.list();
  const category = async (name: string) =>
    existing.find((c) => c.name === name && c.kind === 'expense') ??
    (await repos.moneyCategories.create({ name, kind: 'expense' }));
  const groceries = await category('Groceries');
  const dining = await category('Eating out');
  const pay = { type: 'income' as const, accountId: checking.id };
  await repos.transactions.create({ ...pay, amountCents: 300_000, date: '2026-07-01' });
  await repos.transactions.create({ ...pay, amountCents: 300_000, date: '2026-08-01' });
  const spend = (amountCents: number, date: string, categoryId: string) =>
    repos.transactions.create({ type: 'expense', accountId: checking.id, amountCents, date, categoryId });
  await spend(12_000, '2026-07-10', groceries.id);
  await spend(8_000, '2026-08-05', groceries.id);
  await spend(4_500, '2026-08-09', dining.id);
  await repos.budgets.set(groceries.id, '2026-08', 10_000, false);

  await repos.duties.saveDay(weekdayOf('2026-08-10'), [{ title: 'Take out the bins' }], '2026-08-01');
  const [bins] = await repos.duties.list();
  await repos.duties.setCheck(bins!.id, '2026-08-10', true, '2026-08-10');

  const tagged = await repos.tags.getOrCreate('tired');
  const kept = await repos.journal.create({ entryDate: '2026-08-11', body: 'Secret', tagIds: [tagged.id] });
  await repos.journal.setKeepFromAi(kept.id, true);

  const fctx: FactContext = {
    today: TODAY,
    weekStart: 'mon',
    dayStartHour: 4,
    tagDays: companionTagDays(repos, { 'ai.journal_access': journalAccess }),
  };
  // What the facts may use: no journal, no search (NFR-52).
  const companion = companionRepositories(repos);
  return {
    ...ctx,
    companion,
    fctx,
    sleep,
    exercise,
    mood,
    run,
    job,
    trip,
    books,
    french,
    checking,
    groceries,
    dining,
  };
}

const texts = (facts: Fact[]) => facts.map((f) => factText(f, textCtx));

describe('facts (task 72.3, AI-10, AI-11)', () => {
  it('habit: the measure against the days before, the trend and records, as the pages compute them', async () => {
    const w = await world();
    const facts = await buildFacts(
      w.companion,
      question({ type: 'habit', habitIds: [w.sleep.id], period: { from: '2026-07-16', to: TODAY } }),
      w.fctx,
    );

    const values = valuesByHabit(
      await w.repos.entries.forRange({ from: '2026-01-01', to: TODAY }, [w.sleep.id]),
    ).get(w.sleep.id)!;
    const measure = measureOf(
      w.sleep,
      values,
      { from: '2026-07-16', to: TODAY },
      { weekStart: 'mon', today: TODAY },
    );
    expect(facts[0]).toMatchObject({
      kind: 'measure',
      measure,
      before: { value: 7 },
      link: `/habits/${w.sleep.id}#history`,
    });
    expect(facts[1]).toMatchObject({
      kind: 'trend',
      trend: trendOf(w.sleep, values, TODAY, { weekStart: 'mon' }),
    });
    expect(facts.slice(2).every((f) => f.kind === 'timeline' && f.item.kind === 'record')).toBe(true);

    expect(factText(facts[0]!, textCtx)).toBe(
      'Sleep: averaged 6 h from Jul 16, 2026 to Aug 14, 2026 (30 logged days). Before that, from Jun 16, 2026 to Jul 15, 2026: 7 h.',
    );
    expect(factText(facts[1]!, textCtx)).toBe(
      'Sleep: 6 h a day on average in the last 30 days, down from 7 h.',
    );
    expect(texts(facts).filter((t) => t?.startsWith('Record:'))).toEqual([
      expect.stringMatching(/^Record: Highest Sleep day: 7 h \(\w{3} \d{1,2}, 2026\)\.$/),
      expect.stringMatching(/^Record: Highest Sleep month: averaged [\d.]+ h \([A-Z][a-z]+ 2026\)\.$/),
    ]);
  });

  it('habit: too little data is a fact of its own', async () => {
    const w = await world();
    const facts = await buildFacts(
      w.companion,
      question({ type: 'habit', habitIds: [w.run.id], period: { from: '2026-07-16', to: TODAY } }),
      w.fctx,
    );
    expect(facts[0]).toMatchObject({ kind: 'insufficient', basis: 5, needed: 10, unit: 'scheduled' });
    expect(factText(facts[0]!, textCtx)).toBe(
      'Not enough data for Run from Aug 10, 2026 to Aug 14, 2026: only 5 scheduled days, and 10 are needed.',
    );
  });

  it('habit without a name: what changed, then every active habit', async () => {
    const w = await world();
    const facts = await buildFacts(
      w.companion,
      question({ type: 'habit', period: { from: '2026-07-16', to: TODAY } }),
      w.fctx,
    );
    expect(facts.filter((f) => f.kind === 'trend').map((f) => f.kind === 'trend' && f.habit.name)).toEqual([
      'Sleep',
    ]);
    expect(facts.filter((f) => f.kind !== 'trend')).toHaveLength(4);
  });

  it('what changed: trends, then the timeline in the period, events first', async () => {
    const w = await world();
    const facts = await buildFacts(
      w.companion,
      question({ type: 'what_changed', period: { from: '2026-07-01', to: TODAY } }),
      w.fctx,
    );
    const kinds = facts.map((f) => (f.kind === 'timeline' ? f.item.kind : f.kind));
    expect(kinds[0]).toBe('trend');
    expect(kinds.slice(1, 3)).toEqual(['event', 'event']);
    expect(texts(facts)).toContain('Event: Beach trip · Aug 8, 2026 – Aug 9, 2026.');
    expect(texts(facts)).toContain('Event: New job · Jul 16, 2026.');
    // Records stay with habit questions (models read them as changes).
    expect(kinds).not.toContain('record');
    // An older period has no trends and leaves later events out.
    const spring = await buildFacts(
      w.companion,
      question({ type: 'what_changed', period: { from: '2026-03-01', to: '2026-05-31' } }),
      w.fctx,
    );
    expect(spring.some((f) => f.kind === 'trend' || (f.kind === 'timeline' && f.item.kind === 'event'))).toBe(
      false,
    );
  });

  it('connections: the strongest ones, as the Connections tab finds them', async () => {
    const w = await world();
    const range = { from: '2026-05-17', to: TODAY };
    const facts = await buildFacts(
      w.companion,
      question({ type: 'connections', habitIds: [w.mood.id], period: range }),
      w.fctx,
    );
    const entries = await w.repos.entries.forRange({ from: '2026-05-16', to: TODAY });
    const tab = strongestConnections(
      {
        habits: await w.repos.habits.list({ includeArchived: true }),
        values: valuesByHabit(entries),
        events: await w.repos.events.overlapping({ from: '2026-05-16', to: TODAY }),
        tagDays: [],
      },
      range,
    );
    expect(facts.map((f) => f.kind === 'connection' && f.comparison)).toEqual(
      tab
        .filter(
          (c) =>
            c.outcomeId === w.mood.id ||
            (c.factor.ref.kind === 'habit' && c.factor.ref.habitId === w.mood.id),
        )
        .slice(0, 5),
    );
    expect(texts(facts)).toContain(
      'On days Mood was above 6.5, you did Exercise on 100% of scheduled days, compared with 0% on other days (45 vs 45 days).',
    );
    expect(facts[0]!.link).toBe('/analytics?tab=connections&period=custom&from=2026-05-17&to=2026-08-14');
  });

  it('connections: a short period says so; kept entries and journal access off add no tags', async () => {
    const w = await world();
    const short = await buildFacts(
      w.companion,
      question({ type: 'connections', period: { from: '2026-08-01', to: TODAY } }),
      w.fctx,
    );
    expect(short).toMatchObject([{ kind: 'insufficient', what: 'connections', basis: 14, needed: 28 }]);
    // The only tagged entry is kept from the companion.
    expect(await w.fctx.tagDays({ from: '2026-08-01', to: TODAY })).toEqual([]);
    const off = await world({ journalAccess: false });
    const spy = vi.spyOn(off.repos.journal, 'tagDays');
    expect(await off.fctx.tagDays({ from: '2026-08-01', to: TODAY })).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
    // With access on and the entry not kept, its tag counts.
    await w.repos.journal.setKeepFromAi((await w.repos.journal.forDate('2026-08-11'))[0]!.id, false);
    expect(await w.fctx.tagDays({ from: '2026-08-01', to: TODAY })).toHaveLength(1);
  });

  it('goals: pace and verdict as the goal page shows them; goals without a pace say where they stand', async () => {
    const w = await world();
    const facts = await buildFacts(
      w.companion,
      question({ type: 'goals', period: { from: TODAY, to: TODAY } }),
      w.fctx,
    );
    const books = (await w.repos.goals.get(w.books.id))!;
    const history = await w.repos.goals.progressHistoryFor([books.id]);
    expect(facts[0]).toMatchObject({
      kind: 'pace',
      pace: paceOf(books, history, TODAY),
      link: `/goals/${books.id}`,
    });
    expect(factText(facts[0]!, textCtx)).toMatch(
      /^Goal Read 20 books: 7 of 20 books · .* · (Behind|On track|Ahead|Not enough data)\.$/,
    );
    expect(factText(facts[1]!, textCtx)).toBe(
      'You have an active goal: “Learn French”. Progress: 30%. It has no target date, so its pace can’t be judged.',
    );
  });

  it('money: the month, top categories, budgets and net worth, as the Money page computes them', async () => {
    const w = await world();
    const facts = await buildFacts(
      w.companion,
      question({ type: 'money', period: { from: '2026-08-01', to: TODAY } }),
      w.fctx,
    );
    expect(texts(facts)).toEqual([
      'August 2026 (part of the month): income $3,000.00, spending $125.00 ($0.00 recurring, $125.00 other), net +$2,875.00.',
      'August 2026: $80.00 spent on Groceries, 64% of spending.',
      'August 2026: $45.00 spent on Eating out, 36% of spending.',
      'Groceries budget in August 2026: $80.00 of $100.00 spent, $20.00 left · Near limit.',
      'Net worth: $6,755.00 ($6,755.00 in assets, $0.00 owed); +$2,875.00 this month, +$5,755.00 over 12 months.',
    ]);
    expect(facts[0]!.link).toBe('/money?tab=months&month=2026-08');
    // Named: the category in each month, and the account's balance first.
    const named = await buildFacts(
      w.companion,
      question({
        type: 'money',
        categoryIds: [w.groceries.id],
        accountIds: [w.checking.id],
        period: { from: '2026-07-01', to: TODAY },
      }),
      w.fctx,
    );
    expect(texts(named).filter((t) => t?.includes('Groceries') || t?.startsWith('Checking'))).toEqual([
      'Checking: balance $6,755.00.',
      'August 2026: $80.00 spent on Groceries, 64% of spending.',
      'July 2026: $120.00 spent on Groceries, 100% of spending.',
      'Groceries budget in August 2026: $80.00 of $100.00 spent, $20.00 left · Near limit.',
    ]);
  });

  it('a period: events, logged habits, duties and money in those days', async () => {
    const w = await world();
    const facts = await buildFacts(
      w.companion,
      question({ type: 'period', period: { from: '2026-08-08', to: '2026-08-10' } }),
      w.fctx,
    );
    expect(texts(facts)).toEqual([
      'Event: Beach trip · Aug 8, 2026 – Aug 9, 2026.',
      'Sleep: averaged 6 h from Aug 8, 2026 to Aug 10, 2026 (3 logged days).',
      'Exercise: done 67% of scheduled days from Aug 8, 2026 to Aug 10, 2026 (3 scheduled days).',
      'Mood: averaged 7 / 10 from Aug 8, 2026 to Aug 10, 2026 (3 logged days).',
      'Duties from Aug 8, 2026 to Aug 10, 2026: 1 done on time, 0 done late, 0 missed.',
      'Money from Aug 8, 2026 to Aug 10, 2026: 1 transaction, $0.00 in and $45.00 spent.',
    ]);
  });

  it('says when there is nothing, gives journal questions no facts, and keeps to 20', async () => {
    const empty = await setup(`${TODAY}T12:00:00`);
    const companion = companionRepositories(empty.repos);
    const fctx: FactContext = { today: TODAY, weekStart: 'mon', dayStartHour: 4, tagDays: async () => [] };
    for (const type of ['habit', 'what_changed', 'goals', 'money', 'period'] as const)
      expect(
        (await buildFacts(companion, question({ type, period: { from: '2026-08-01', to: TODAY } }), fctx))[0]!
          .kind,
      ).toBe('nothing');
    expect(await buildFacts(companion, question({ type: 'journal' }), fctx)).toEqual([]);
    expect(await buildFacts(companion, question({ type: 'none' }), fctx)).toEqual([]);

    for (let n = 0; n < 25; n++)
      await empty.repos.events.create({ name: `Event ${n}`, startDate: '2026-08-02' });
    const many = await buildFacts(
      companion,
      question({ type: 'period', period: { from: '2026-08-01', to: TODAY } }),
      fctx,
    );
    expect(many).toHaveLength(MAX_FACTS);
    expect(factSources(many, textCtx)).toHaveLength(MAX_FACTS);
  });
});

describe('companionRepositories (NFR-52)', () => {
  it('hands out every repository but the journal and search', async () => {
    const { repos } = await setup(`${TODAY}T12:00:00`);
    const companion = companionRepositories(repos);
    expect('journal' in companion).toBe(false);
    expect('search' in companion).toBe(false);
    expect(Object.keys(companion).sort()).toEqual(
      Object.keys(repos)
        .filter((k) => k !== 'journal' && k !== 'search')
        .sort(),
    );
  });
});
