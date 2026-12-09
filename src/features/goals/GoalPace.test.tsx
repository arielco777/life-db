// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { Route, Routes } from 'react-router-dom';
import { GoalRoutes } from './GoalPages';
import { renderWithApp } from '../../../tests/render';
import type { setup } from '../../../tests/helpers';
import { naturalId } from '@/domain/ids';
import { logicalToday } from '@/domain/services/clock';
import { addDays } from '@/domain/services/dates';
import type { NewGoal } from '@/domain/repositories';
import { AnalyticsPage } from '@/features/analytics/AnalyticsPage';
import { HabitRoutes } from '@/features/habits/HabitPages';

/** The goal page's Pace section, Overdue markers, linked habits and the Goals tab (Phase 41). */

type Ctx = Awaited<ReturnType<typeof setup>>;

const T = logicalToday(4);
const d = (n: number) => addDays(T, n);

/** Replaces the goal's history with these points (the repository dates its own by its clock). */
function setHistory(ctx: Ctx, goalId: string, mode: 'numeric' | 'manual', points: [string, number][]) {
  ctx.db.prepare('DELETE FROM goal_progress WHERE goal_id = ?').run(goalId);
  const insert = ctx.db.prepare(
    `INSERT INTO goal_progress (id, goal_id, mode, date, value, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
  );
  for (const [date, value] of points)
    insert.run(naturalId('goal_progress', goalId, mode, date), goalId, mode, date, value);
}

async function open(route: string, seed: (ctx: Ctx) => Promise<unknown>) {
  return renderWithApp(
    async (ctx) => {
      await ctx.repos.settings.set('onboarding.completed', true);
      await ctx.repos.settings.set('date_format', 'yyyy-MM-dd');
      await seed(ctx);
      return (
        <main>
          <Routes>
            <Route path="/goals/*" element={<GoalRoutes />} />
            <Route path="/habits/*" element={<HabitRoutes />} />
            <Route path="/analytics" element={<AnalyticsPage />} />
          </Routes>
        </main>
      );
    },
    { route },
  );
}

const books = (over: Partial<NewGoal> = {}): NewGoal => ({
  title: 'Read 20 books',
  progressMode: 'numeric',
  progressCurrent: 7,
  progressTarget: 20,
  progressUnit: 'books',
  startDate: d(-200),
  targetDate: d(30),
  ...over,
});

const axeClean = async () => {
  const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual(
    [],
  );
};

describe('Pace on the goal page (PACE-6)', () => {
  it('a numeric goal: sentence, verdict, chart with a dashed start, table and keyboard readout', async () => {
    let id = '';
    const app = await open('/goals', async (ctx) => {
      id = (await ctx.repos.goals.create(books())).id;
      // 4 books 90 days ago (the window's first day), 7 now: 3 in 90 days, 1 a month.
      setHistory(ctx, id, 'numeric', [[d(-89), 4]]);
    });
    await app.user.click(await screen.findByRole('link', { name: 'Read 20 books' }));
    const section = await screen.findByRole('region', { name: 'Pace' });
    const sentence = within(section).getByText(/^7 of 20 books ·/);
    expect(sentence.textContent).toMatch(
      new RegExp(
        `^7 of 20 books · about 1 book a month over the last 90 days · at this pace, done around \\w+ \\d{4}, ` +
          `after your target date \\(${d(30)}\\) · Behind$`,
      ),
    );
    expect(within(sentence).getByText('Behind').tagName).toBe('STRONG');

    // The part before the first recorded point is assumed: dashed, and said in words.
    const chart = within(section).getByRole('group', { name: /^Read 20 books, progress/ });
    expect(chart).toHaveAccessibleName(
      expect.stringContaining('The start, before the first recorded value, is assumed'),
    );
    expect(section.querySelectorAll('.chart-progress.assumed')).toHaveLength(1);
    expect(section.querySelectorAll('.chart-progress:not(.assumed)')).toHaveLength(1);
    expect(section.querySelector('.chart-target')).not.toBeNull();
    expect(section.querySelector('.chart-target-date')).not.toBeNull();

    const rows = within(within(section).getByRole('table')).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.textContent)).toEqual([
      `${d(-200)}0 books (assumed)`,
      `${d(-89)}4 books`,
      `${T}7 books`,
    ]);

    chart.focus();
    fireEvent.keyDown(chart, { key: 'ArrowRight' });
    expect(within(chart).getByText(`${d(-200)}: 0 books (assumed)`)).toBeInTheDocument();
    fireEvent.keyDown(chart, { key: 'End' });
    expect(within(chart).getByText(`${T}: 7 books`)).toBeInTheDocument();
    await axeClean();
  });

  it('a manual goal ahead of its target date', async () => {
    const app = await open('/goals', async (ctx) => {
      const g = await ctx.repos.goals.create({
        title: 'Garden',
        progressMode: 'manual',
        progressManual: 90,
        startDate: d(-200),
        targetDate: d(100),
      });
      setHistory(ctx, g.id, 'manual', [[d(-89), 0]]);
    });
    await app.user.click(await screen.findByRole('link', { name: 'Garden' }));
    const section = await screen.findByRole('region', { name: 'Pace' });
    expect(within(section).getByText(/^90% ·/).textContent).toBe(
      `90% · about 1% a day over the last 90 days · at this pace, done ${d(10)}, before your target date (${d(100)}) · Ahead`,
    );
  });

  it('a goal without a pace but with history gets the chart alone', async () => {
    const app = await open('/goals', async (ctx) => {
      const g = await ctx.repos.goals.create(books({ title: 'No date', targetDate: undefined }));
      setHistory(ctx, g.id, 'numeric', [[d(-30), 3]]);
    });
    await app.user.click(await screen.findByRole('link', { name: 'No date' }));
    const section = await screen.findByRole('region', { name: 'Progress over time' });
    expect(within(section).queryByText(/·/)).toBeNull();
    expect(within(section).getByRole('group', { name: /^No date, progress/ })).toBeInTheDocument();
  });

  it('a goal without a pace or history shows neither', async () => {
    const app = await open('/goals', ({ repos }) => repos.goals.create({ title: 'Plain' }));
    await app.user.click(await screen.findByRole('link', { name: 'Plain' }));
    await screen.findByRole('region', { name: 'Milestones' });
    expect(screen.queryByRole('region', { name: 'Pace' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Progress over time' })).toBeNull();
  });
});

describe('Overdue milestones (PACE-5)', () => {
  it('marks them in words and counts them next to the verdict', async () => {
    const app = await open('/goals', async ({ repos }) => {
      const g = await repos.goals.create({ title: 'Trip', startDate: d(-100), targetDate: d(60) });
      await repos.goals.addMilestone(g.id, { title: 'Book flights', targetDate: d(-10) });
      await repos.goals.addMilestone(g.id, { title: 'Pack', targetDate: d(5) });
      await repos.goals.addMilestone(g.id, { title: 'Visa', targetDate: d(-20) });
    });
    await app.user.click(await screen.findByRole('link', { name: 'Trip' }));
    const pace = await screen.findByRole('region', { name: 'Pace' });
    expect(within(pace).getByText(/^0 of 3 milestones ·/).textContent).toBe(
      `0 of 3 milestones · no progress in the last 90 days · Behind · 2 overdue milestones`,
    );
    const rows = within(screen.getByRole('region', { name: 'Milestones' })).getAllByRole('listitem');
    const overdue = rows
      .filter((r) => within(r).queryByText('Overdue'))
      .map((r) => within(r).getByRole('checkbox'));
    expect(overdue.map((c) => c.closest('label')!.textContent)).toEqual(['Book flights', 'Visa']);
  });
});

describe('Linked habits on the goal page (PACE-7)', () => {
  it('the last 30 days and trend for each, archived ones last without numbers', async () => {
    const app = await open('/goals', async ({ repos }) => {
      const read = await repos.habits.create({
        name: 'Read',
        type: 'number',
        unit: 'pages',
        startDate: d(-200),
      });
      const old = await repos.habits.create({ name: 'Old habit', type: 'boolean', startDate: d(-200) });
      for (let i = 0; i < 30; i++) await repos.entries.set(read.id, d(-i), 20);
      for (let i = 30; i < 120; i++) await repos.entries.set(read.id, d(-i), 40);
      await repos.habits.archive(old.id, true);
      await repos.goals.create({ title: 'Read more', habitIds: [old.id, read.id] });
    });
    await app.user.click(await screen.findByRole('link', { name: 'Read more' }));
    const list = await screen.findByRole('list', { name: 'Linked habits' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((i) => within(i).getAllByRole('link')[0]!.textContent)).toEqual(['Read', 'Old habit']);
    await waitFor(() =>
      expect(within(items[0]!).getByText(/^averaged/).textContent).toBe(
        'averaged 20 pages (30 days) · ↘ down from 40 pages',
      ),
    );
    expect(within(items[0]!).getByRole('link', { name: 'Read: history' })).toBeInTheDocument();
    expect(within(items[1]!).getByText('(archived)')).toBeInTheDocument();
    expect(within(items[1]!).queryByText(/averaged|done/)).toBeNull();
    expect(within(items[1]!).queryByRole('link', { name: 'Old habit: history' })).toBeNull();
    await axeClean();
  });
});

describe('Goals tab (PACE-8)', () => {
  it('a Pace column, and Behind goals first', async () => {
    await open('/analytics?tab=goals', async (ctx) => {
      const { repos } = ctx;
      const make = async (title: string, over: Partial<NewGoal>, history = true) => {
        const g = await repos.goals.create(books({ title, progressUnit: undefined, ...over }));
        if (history) setHistory(ctx, g.id, 'numeric', [[d(-89), 0]]);
        return g;
      };
      await make('No date', { targetDate: undefined }, false);
      await make('Reached', { progressCurrent: 100, progressTarget: 100 });
      // Span 230 days, so 23 days early is ahead. 1 a day from 0, 90 days ago.
      await make('Ahead', { progressCurrent: 90, progressTarget: 95 });
      await make('Too new', { startDate: d(-5) }, false);
      await make('On track', { progressCurrent: 90, progressTarget: 110 });
      await make('Behind', { progressCurrent: 9, progressTarget: 100 });
      const trip = await repos.goals.create({ title: 'Trip (paused)', status: 'paused' });
      await repos.goals.addMilestone(trip.id, { title: 'Visa', targetDate: d(-3) });
    });
    const table = await screen.findByRole('table', {
      name: 'Goals with status, progress, pace and target date',
    });
    await waitFor(() =>
      expect(
        within(table)
          .getAllByRole('rowheader')
          .map((r) => r.textContent),
      ).toEqual(['Behind', 'On track', 'Ahead', 'Too new', 'Reached', 'No date', 'Trip (paused)']),
    );
    const paceOf = (title: string) => {
      const row = within(table).getByRole('rowheader', { name: title }).closest('tr')!;
      return within(row).getAllByRole('cell')[2]!.textContent;
    };
    expect(paceOf('Behind')).toMatch(/^BehindDone around \w+ \d{4}$/);
    expect(paceOf('On track')).toBe(`On trackDone ${d(20)}`);
    expect(paceOf('Ahead')).toBe(`AheadDone ${d(5)}`);
    expect(paceOf('Too new')).toBe('Not enough data');
    expect(paceOf('Reached')).toBe('Reached');
    expect(paceOf('No date')).toBe('–');
    expect(paceOf('Trip (paused)')).toBe('1 overdue milestone');
    await axeClean();
  });
});
