import { hasUncheckedNumbers } from './Answer';
import { factSources, type FactTextContext } from './factText';
import { periodSummary, withSummary } from './periodSummary';
import type { Fact, FactHabit } from '@/domain/services/ai/facts';
import { DATE_FORMATS, formatDate } from '@/domain/services/dateFormat';

const ctx: FactTextContext = { today: '2026-08-14', formatDate: (d) => formatDate(d) };
const WEEKEND = { from: '2026-08-08', to: '2026-08-09' };
const habit = (name: string, extra: Partial<FactHabit>): FactHabit => ({
  id: name,
  name,
  type: 'number',
  frequency: { kind: 'daily' } as unknown as FactHabit['frequency'],
  ...extra,
});
const measure = (h: FactHabit, value: number | null, range = WEEKEND): Fact => ({
  kind: 'measure',
  habit: h,
  range,
  measure: { value, basis: 2 } as Extract<Fact, { kind: 'measure' }>['measure'],
  before: null,
  link: `/habits/${h.id}`,
});
const sleep = habit('Sleep', { unit: 'h' });
const mood = habit('Mood', { type: 'rating', ratingScale: { min: 1, max: 10 } });
const event: Fact = {
  kind: 'timeline',
  item: { kind: 'event', eventId: 'e', name: 'Trip', date: '2026-08-08', from: '2026-08-08', ongoing: false },
  habits: [],
  link: '/events/e',
};
const duties = (onTime: number, late: number, missed: number): Fact => ({
  kind: 'duties',
  range: WEEKEND,
  onTime,
  late,
  missed,
  link: '/analytics',
});
const money = (incomeCents: number, expenseCents: number): Fact => ({
  kind: 'money_period',
  range: WEEKEND,
  incomeCents,
  expenseCents,
  count: 2,
  link: '/money',
});
const text = (...facts: Fact[]) => periodSummary(facts, ctx)?.text;

describe('periodSummary (AI-19)', () => {
  it('gives the dates and each figure with its source', () => {
    expect(periodSummary([measure(sleep, 6), measure(mood, 3)], ctx)).toEqual({
      text: 'Aug 8, 2026 – Aug 9, 2026: Sleep averaged 6 h [1]. Mood averaged 3 / 10 [2].',
      sourceNumbers: [1, 2],
    });
  });

  it('works with one figure on one day', () => {
    const day = { from: '2026-08-08', to: '2026-08-08' };
    expect(text(measure(habit('Run', { type: 'boolean' }), 1, day))).toBe(
      'Aug 8, 2026: Run done 100% of scheduled days [1].',
    );
  });

  it('includes duties and money, without zeros', () => {
    expect(text(duties(3, 0, 1), money(0, 4550))).toBe(
      'Aug 8, 2026 – Aug 9, 2026: Duties: 3 done on time, 1 missed [1]. Money: $45.50 spent [2].',
    );
    expect(text(duties(0, 2, 0), money(10000, 0))).toBe(
      'Aug 8, 2026 – Aug 9, 2026: Duties: 2 done late [1]. Money: $100.00 in [2].',
    );
  });

  it('is null without figures', () => {
    expect(periodSummary([], ctx)).toBeNull();
    expect(periodSummary([event, duties(0, 0, 0), money(0, 0), measure(sleep, null)], ctx)).toBeNull();
    expect(
      periodSummary([{ kind: 'nothing', about: 'period', range: WEEKEND, link: '/timeline' }], ctx),
    ).toBeNull();
  });

  it('keeps the first 4 figures, with the numbers their sources have', () => {
    const facts = [event, ...['A', 'B', 'C', 'D', 'E'].map((n, i) => measure(habit(n, {}), i + 11))];
    const summary = periodSummary(facts, ctx)!;
    const sources = factSources(facts, ctx);
    expect(summary.sourceNumbers).toHaveLength(4);
    summary.sourceNumbers.forEach((n, i) => {
      expect(sources[n - 1]!.text).toContain(`averaged ${i + 11} `);
      expect(summary.text).toContain(`averaged ${i + 11} [${n}]`);
    });
  });

  it('gives the days the figures cover, so every date and number is in a source', () => {
    const late = { from: '2026-08-05', to: '2026-08-14' };
    expect(text(measure(sleep, 6, late))).toMatch(/^Aug 5, 2026 – Aug 14, 2026: /);
    for (const { pattern } of DATE_FORMATS) {
      const c = { ...ctx, formatDate: (d: string) => formatDate(d, pattern) };
      const facts = [measure(sleep, 6.25, late), duties(3, 1, 2), money(123456, 4550)];
      const sources = factSources(facts, c).map((s, i) => ({ ...s, n: i + 1 }));
      expect(hasUncheckedNumbers(periodSummary(facts, c)!.text, sources, ''), pattern).toBe(false);
    }
  });
});

describe('withSummary', () => {
  const line = 'Aug 8, 2026: Sleep averaged 6 h [1].';
  it('puts the line first, as its own paragraph', () => {
    expect(withSummary(line, ' A calm day.')).toBe(`${line}\n\nA calm day.`);
    expect(withSummary(line, '')).toBe(line);
  });

  it('drops the line when the model starts by writing it again, also while it streams', () => {
    expect(withSummary(line, `${line} A calm day.`)).toBe(`${line}\n\nA calm day.`);
    expect(withSummary(line, 'Aug 8, 2026: Sl', { streaming: true })).toBe(line);
    expect(withSummary(line, 'Aug 8, 2026: Sleep was fine', { streaming: true })).toBe(
      `${line}\n\nAug 8, 2026: Sleep was fine`,
    );
    // Finished, a short answer that happens to match the line's start is kept.
    expect(withSummary(line, 'Aug 8, 2026')).toBe(`${line}\n\nAug 8, 2026`);
  });
});
