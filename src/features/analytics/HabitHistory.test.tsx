// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { HabitHistory } from './HabitHistory';
import { renderWithApp } from '../../../tests/render';
import type { setup } from '../../../tests/helpers';
import { eachDay } from '@/domain/services/dates';
import type { Habit } from '@/domain/types';

type Repos = Awaited<ReturnType<typeof setup>>['repos'];

// Monday, August 31, 2026.
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 7, 31, 12, 0) }));
afterEach(() => vi.useRealTimers());

async function open(seed: (repos: Repos) => Promise<Habit>, route = '/habits/x') {
  return renderWithApp(
    async ({ repos }) => {
      await repos.settings.set('date_format', 'yyyy-MM-dd');
      const habit = await seed(repos);
      return (
        <main>
          <HabitHistory habit={(await repos.habits.get(habit.id))!} />
        </main>
      );
    },
    { route },
  );
}

const history = () => screen.getByRole('region', { name: /^History/ });
const fact = (term: string) => within(history()).getByText(term).nextElementSibling!.textContent;

/** Run: every day from May 3 to Jun 5, 2025 (34 days), every other day in 2026 so far. */
async function run(repos: Repos) {
  const h = await repos.habits.create({
    name: 'Run',
    type: 'boolean',
    startDate: '2024-03-14',
    target: { value: 1, op: 'at_least', period: 'day' },
  });
  for (const d of eachDay({ from: '2025-05-03', to: '2025-06-05' })) await repos.entries.set(h.id, d, 1);
  for (const [i, d] of eachDay({ from: '2026-01-01', to: '2026-08-31' }).entries())
    if (i % 2 === 0) await repos.entries.set(h.id, d, 1);
  return h;
}

describe('habit history (task 29.1, HIST-1..5)', () => {
  it('charts the whole life by month, with a row per year and partial years noted', async () => {
    await open(run);
    const h = await screen.findByRole('region', { name: /^History/ });
    expect(within(h).getByRole('heading', { level: 2 })).toHaveTextContent('History since 2024-03-14');
    expect(
      within(h).getByRole('group', { name: /^Run, whole history, by month, with a 3-month average line\./ }),
    ).toBeInTheDocument();
    const rows = within(within(h).getByRole('table', { name: 'Run, year by year' })).getAllByRole('row');
    expect(rows.map((r) => [...r.querySelectorAll('th, td')].map((c) => c.textContent))).toEqual([
      ['Year', 'Done / expected', 'Completion', 'Longest streak'],
      ['2026 (so far)', '122 / 243', '50%', '1 day'],
      ['2025', '34 / 365', '9%', '34 days'],
      ['2024 (from 03-14)', '0 / 293', '0%', '0 days'],
    ]);
  });

  it('names the best and worst months by the target, and the longest streak with its dates', async () => {
    await open(run);
    await screen.findByRole('region', { name: /^History/ });
    expect(fact('Best month')).toBe('May 2025 · 94%');
    // Many months are at 0%; ties go to the most recent one.
    expect(fact('Worst month')).toBe('Dec 2025 · 0%');
    expect(fact('Longest streak ever')).toBe('34 days · 2025-05-03 – 2025-06-05');
  });

  it('without a target: highest and lowest, and the extreme days', async () => {
    await open(async (r) => {
      const h = await r.habits.create({
        name: 'Coffee',
        type: 'number',
        unit: 'cups',
        startDate: '2025-01-01',
      });
      for (const d of eachDay({ from: '2025-01-01', to: '2025-01-31' })) await r.entries.set(h.id, d, 2);
      for (const d of eachDay({ from: '2025-02-01', to: '2025-02-28' })) await r.entries.set(h.id, d, 4);
      await r.entries.set(h.id, '2025-03-05', 7);
      return h;
    });
    await screen.findByRole('region', { name: /^History/ });
    expect(fact('Highest month')).toBe('Feb 2025 · 4 cups');
    expect(fact('Lowest month')).toBe('Jan 2025 · 2 cups');
    expect(fact('Highest day')).toBe('7 cups · 2025-03-05');
    expect(fact('Lowest day')).toBe('2 cups · 2025-01-31');
  });

  it('a young habit: no trend and not enough history to compare months yet', async () => {
    await open(async (r) => {
      const h = await r.habits.create({ name: 'Fresh', type: 'rating', startDate: '2026-08-20' });
      await r.entries.set(h.id, '2026-08-21', 7);
      return h;
    });
    expect(
      await within(await screen.findByRole('region', { name: 'Trend' })).findByText(
        'Trend: not enough data yet',
      ),
    ).toBeInTheDocument();
    expect(fact('Months')).toBe('Not enough history yet to compare months.');
    // Under 62 days: charted by day.
    expect(
      within(history()).getByRole('group', { name: /^Fresh, whole history, by day/ }),
    ).toBeInTheDocument();
  });

  it('an ended habit’s history stops at its end date (HIST-5)', async () => {
    await open(async (r) => {
      const h = await r.habits.create({
        name: 'Old',
        type: 'boolean',
        startDate: '2024-06-01',
        endDate: '2025-06-30',
      });
      await r.entries.set(h.id, '2025-06-30', 1);
      return h;
    });
    const rows = within(await screen.findByRole('table', { name: 'Old, year by year' })).getAllByRole('row');
    expect(rows.slice(1).map((r) => r.querySelector('th')!.textContent)).toEqual([
      '2025 (to 06-30)',
      '2024 (from 06-01)',
    ]);
  });

  it('scrolls to the history when the link from Analytics opens it (#history)', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    await open(run, '/habits/x#history');
    await screen.findByRole('region', { name: /^History/ });
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    expect(scroll.mock.contexts[0]).toBe(document.getElementById('history'));
  });

  it('passes axe', async () => {
    await open(run);
    await screen.findByRole('region', { name: /^History/ });
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual(
      [],
    );
  });
});
