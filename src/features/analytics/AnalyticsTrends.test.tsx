// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { Route, Routes, useLocation } from 'react-router-dom';
import { AnalyticsPage } from './AnalyticsPage';
import { renderWithApp } from '../../../tests/render';
import type { setup } from '../../../tests/helpers';
import { addDays, eachDay } from '@/domain/services/dates';

type Repos = Awaited<ReturnType<typeof setup>>['repos'];

// Today is Monday, August 31, 2026: the last 30 days are Aug 2–31, the 90 before May 4 – Aug 1.
const TODAY = '2026-08-31';
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 7, 31, 12, 0) }));
afterEach(() => vi.useRealTimers());

function Where() {
  const l = useLocation();
  return <output aria-label="url">{l.pathname + l.search}</output>;
}

async function open(route: string, seed?: (repos: Repos) => Promise<unknown>) {
  return renderWithApp(
    async ({ repos }) => {
      await repos.settings.set('date_format', 'yyyy-MM-dd');
      await seed?.(repos);
      return (
        <main>
          <Routes>
            <Route path="/analytics" element={<AnalyticsPage />} />
            <Route path="/habits/:id" element={<p>Habit page</p>} />
          </Routes>
          <Where />
        </main>
      );
    },
    { route },
  );
}

const recent = eachDay({ from: addDays(TODAY, -29), to: TODAY });
const baseline = eachDay({ from: addDays(TODAY, -119), to: addDays(TODAY, -30) });

/** Sleep down 7 → 6 h; Exercise down from every day to every other day; Read steady. */
async function seedChanges(repos: Repos) {
  const sleep = await repos.habits.create({
    name: 'Sleep',
    type: 'number',
    unit: 'h',
    startDate: '2024-01-01',
  });
  const exercise = await repos.habits.create({
    name: 'Exercise',
    type: 'boolean',
    startDate: '2024-01-01',
    target: { value: 1, op: 'at_least', period: 'day' },
  });
  const read = await repos.habits.create({ name: 'Read', type: 'duration', startDate: '2024-01-01' });
  const old = await repos.habits.create({ name: 'Old habit', type: 'number', startDate: '2024-01-01' });
  for (const d of baseline) {
    await repos.entries.set(sleep.id, d, 7);
    await repos.entries.set(exercise.id, d, 1);
    await repos.entries.set(read.id, d, 30);
    await repos.entries.set(old.id, d, 10);
  }
  for (const [i, d] of recent.entries()) {
    await repos.entries.set(sleep.id, d, 6);
    if (i % 2 === 0) await repos.entries.set(exercise.id, d, 1);
    await repos.entries.set(read.id, d, 31);
    await repos.entries.set(old.id, d, 1);
  }
  await repos.entries.set(sleep.id, '2024-01-01', 8); // the first day of All time
  await repos.habits.archive(old.id, true);
}

const card = (name: string) => screen.getByRole('article', { name });

describe('Analytics: trends and What changed (tasks 28.3, 28.4)', () => {
  it('lists the habits that changed most, in plain sentences, linking to their history (TRND-4)', async () => {
    const { user } = await open('/analytics', seedChanges);
    const block = await screen.findByRole('region', { name: 'What changed' });
    const items = within(block)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(items).toEqual([
      '↘ Exercise: done 50% of scheduled days in the last 30 days, down from 100%.',
      '↘ Sleep: 6 h a day on average in the last 30 days, down from 7 h.',
    ]);
    await user.click(within(block).getByRole('link', { name: 'Sleep' }));
    expect(screen.getByLabelText('url')).toHaveTextContent(/^\/habits\/[\w-]+$/);
  });

  it('says so when nothing changed much', async () => {
    await open('/analytics', async (r) => {
      const h = await r.habits.create({ name: 'Read', type: 'duration', startDate: '2024-01-01' });
      for (const d of [...baseline, ...recent]) await r.entries.set(h.id, d, 30);
    });
    const block = await screen.findByRole('region', { name: 'What changed' });
    expect(within(block).getByText('No big changes in the last 30 days.')).toBeInTheDocument();
  });

  it('shows each card’s trend in words, with the target direction and a History link (TRND-3)', async () => {
    await open('/analytics?tab=habits', seedChanges);
    await screen.findByRole('article', { name: 'Exercise' });
    await waitFor(() => expect(within(card('Sleep')).getByText('Down 14%')).toBeInTheDocument());
    expect(within(card('Sleep')).getByText(/last 30 days vs the 90 before$/)).toBeInTheDocument();
    expect(within(card('Exercise')).getByText('Down 50 points').parentElement).toHaveTextContent(
      '↘ Down 50 points · last 30 days vs the 90 before · away from your target',
    );
    expect(within(card('Read')).getByText('Steady')).toBeInTheDocument();
    expect(within(card('Sleep')).getByRole('link', { name: 'Sleep: history' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/habits\/[\w-]+#history$/),
    );
  });

  it('a new habit has no trend yet', async () => {
    await open('/analytics?tab=habits', async (r) => {
      const h = await r.habits.create({ name: 'Fresh', type: 'number', startDate: '2026-08-20' });
      await r.entries.set(h.id, '2026-08-21', 2);
    });
    expect(
      await within(await screen.findByRole('article', { name: 'Fresh' })).findByText(
        'Trend: not enough data yet',
      ),
    ).toBeInTheDocument();
  });
});

describe('Analytics: All time and long charts (tasks 28.1, 28.2)', () => {
  it('All time runs from the first habit’s start, charts by month, and has no comparison (ANL-6, ANL-7)', async () => {
    const { user } = await open('/analytics?tab=habits', seedChanges);
    await screen.findByRole('article', { name: 'Sleep' });
    await user.click(screen.getByRole('radio', { name: 'All time' }));
    expect(screen.getByLabelText('url')).toHaveTextContent('/analytics?period=all&tab=habits');
    expect(screen.queryByRole('button', { name: 'Previous period' })).toBeNull();
    const sleep = await screen.findByRole('article', { name: 'Sleep' });
    expect(
      within(sleep).getByRole('group', { name: /^Sleep, All time, by month, with a 3-month average line\./ }),
    ).toBeInTheDocument();
    // The comparison column says there's no earlier period.
    const table = within(sleep).getByRole('table', { name: 'Sleep stats' });
    expect(within(table).getByLabelText('No earlier period')).toHaveTextContent('—');
    expect(
      within(table)
        .getAllByRole('cell')
        .filter((_, i) => i % 2 === 1)
        .every((c) => c.textContent === '—'),
    ).toBe(true);
    // Month bars run from January 2024 to August 2026, labelled by month.
    await user.click(within(sleep).getByText('Show as table'));
    const rows = within(within(sleep).getByRole('table', { name: 'Sleep, All time' })).getAllByRole('row');
    expect(rows).toHaveLength(1 + 32);
    expect(rows[1]).toHaveTextContent(/^Jan 2024/);
    expect(rows.at(-1)).toHaveTextContent(/^Aug 2026/);
  });

  it('reads the rolling average in the table view and the keyboard readout (TRND-1, NFR-24)', async () => {
    const { user } = await open('/analytics?period=month&from=2026-08-01&tab=habits', seedChanges);
    const sleep = await screen.findByRole('article', { name: 'Sleep' });
    await user.click(within(sleep).getByText('Show as table'));
    const table = within(sleep).getByRole('table', { name: 'Sleep, August 2026' });
    expect(within(table).getByRole('columnheader', { name: '7-day average' })).toBeInTheDocument();
    // The line reads only bars in the period: from Aug 4 (4 of 7 days) on; by Aug 14 it's all 6 h.
    expect(
      [...within(table).getAllByRole('row')[14]!.querySelectorAll('th, td')].map((c) => c.textContent),
    ).toEqual(['08-14', '6 h', '6 h']);
    const chart = within(sleep).getByRole('group', { name: /with a 7-day average line/ });
    chart.focus();
    await user.keyboard('{Home}');
    expect(within(sleep).getByText('08-01: 7 h')).toBeInTheDocument();
    for (let i = 0; i < 3; i++) await user.keyboard('{ArrowRight}');
    expect(within(sleep).getByText('08-04: 6 h, 7-day average: 6.3 h')).toBeInTheDocument();
    // Daily yes/no charts have no line.
    expect(
      within(card('Exercise')).getByRole('group', { name: /^Exercise, August 2026, by day\. / }),
    ).toBeInTheDocument();
  });

  it('passes axe', async () => {
    await open('/analytics?tab=habits', seedChanges);
    await screen.findByRole('article', { name: 'Sleep' });
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual(
      [],
    );
  });
});
