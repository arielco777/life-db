// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { Route, Routes } from 'react-router-dom';
import { resetDayGoalsExpanded, setDayGoalRowProbe } from './DayGoals';
import { renderWithApp } from '../../../tests/render';
import type { setup } from '../../../tests/helpers';
import { logicalToday } from '@/domain/services/clock';
import { monthOf } from '@/domain/services/dates';
import { DayRoute } from '@/features/day/DayPage';

type Repos = Awaited<ReturnType<typeof setup>>['repos'];

const today = logicalToday(4);

async function open(seed: (repos: Repos) => Promise<unknown>, route = `/day/${today}`) {
  return renderWithApp(
    async ({ repos }) => {
      await repos.settings.set('onboarding.completed', true);
      await seed(repos);
      return (
        <main>
          <Routes>
            <Route path="/day/:date?" element={<DayRoute />} />
          </Routes>
        </main>
      );
    },
    { route },
  );
}

/** `count` goals linked to Read (the first `linkRun` also to Run), titled "Goal 1"… in sort order. */
async function seedGoals(repos: Repos, count: number, over: (i: number) => object = () => ({})) {
  const read = await repos.habits.create({ name: 'Read', type: 'boolean', startDate: '2020-01-01' });
  const run = await repos.habits.create({ name: 'Run', type: 'boolean', startDate: '2020-01-01' });
  const ids: string[] = [];
  for (let i = 1; i <= count; i++)
    ids.push((await repos.goals.create({ title: `Goal ${i}`, habitIds: [read.id], ...over(i) })).id);
  return { read, run, ids };
}

const titles = () =>
  within(screen.getByRole('list', { name: 'Goals' }))
    .getAllByRole('link')
    .map((l) => l.textContent);

beforeEach(() => resetDayGoalsExpanded());
afterEach(() => setDayGoalRowProbe(null));

describe('Daily view goals section (DAY-6)', () => {
  it('shows the 5 most relevant goals, the count in the title, and the rest on request', async () => {
    const app = await open((repos) =>
      seedGoals(repos, 8, (i) => ({
        priority: i === 7 ? 'high' : i === 2 ? 'low' : 'medium',
        months: i === 8 ? [monthOf(today)] : [],
      })),
    );
    await screen.findByRole('list', { name: 'Goals' });
    expect(screen.getByRole('heading', { name: 'Goals (5 of 8)' })).toBeInTheDocument();
    // The month goal, then high priority, then the goals' order; low priority last.
    expect(titles()).toEqual(['Goal 8', 'Goal 7', 'Goal 1', 'Goal 3', 'Goal 4']);

    const button = screen.getByRole('button', { name: 'Show 3 more goals' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveAttribute('aria-controls', 'day-goals-list');
    await app.user.click(button);
    expect(titles()).toEqual([
      'Goal 8',
      'Goal 7',
      'Goal 1',
      'Goal 3',
      'Goal 4',
      'Goal 5',
      'Goal 6',
      'Goal 2',
    ]);
    expect(screen.getByRole('heading', { name: 'Goals' })).toBeInTheDocument();
    const fewer = screen.getByRole('button', { name: 'Show fewer goals' });
    expect(fewer).toHaveAttribute('aria-expanded', 'true');
    expect(fewer).toHaveFocus();

    await app.user.click(fewer);
    expect(titles()).toHaveLength(5);
    // Not hidden: not rendered at all.
    expect(screen.queryByRole('link', { name: 'Goal 2' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show 3 more goals' })).toHaveFocus();

    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });

  it('has no button or count with 5 goals or fewer', async () => {
    await open((repos) => seedGoals(repos, 5));
    await screen.findByRole('list', { name: 'Goals' });
    expect(titles()).toHaveLength(5);
    expect(screen.getByRole('heading', { name: 'Goals' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /goals$/ })).toBeNull();
  });

  it('stays expanded on other days for the session', async () => {
    const app = await open((repos) => seedGoals(repos, 7));
    await app.user.click(await screen.findByRole('button', { name: 'Show 2 more goals' }));
    await app.user.click(screen.getByRole('link', { name: 'Previous day' }));
    await waitFor(() => expect(screen.getByRole('link', { name: 'Next day' })).toBeInTheDocument());
    await waitFor(() => expect(titles()).toHaveLength(7));
    expect(screen.getByRole('button', { name: 'Show fewer goals' })).toBeInTheDocument();
  });
});

describe('Daily view saves (DAY-7)', () => {
  it('re-renders only the goal rows that link the saved habit', async () => {
    let linkRun: string[] = [];
    const app = await open(async (repos) => {
      const { read, run, ids } = await seedGoals(repos, 7);
      // Goals 2 and 5 also link Run; the rest only Read.
      linkRun = [ids[1]!, ids[4]!];
      for (const id of linkRun) await repos.goals.update(id, { habitIds: [read.id, run.id] });
    });
    await app.user.click(await screen.findByRole('button', { name: 'Show 2 more goals' }));
    await waitFor(() => expect(titles()).toHaveLength(7));

    const rendered: string[] = [];
    act(() => setDayGoalRowProbe((id) => rendered.push(id)));
    const box = screen.getByRole('checkbox', { name: /^Run,/ });
    await app.user.click(box);
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: /^Run,/ })).toHaveAttribute('aria-checked', 'true'),
    );
    // Let the save settle (the refetch after the optimistic update renders again).
    await new Promise((r) => setTimeout(r, 100));
    expect(new Set(rendered)).toEqual(new Set(linkRun));
    expect(
      within(screen.getByRole('list', { name: 'Habits for Goal 2' })).getByText('Run: ✓'),
    ).toBeInTheDocument();
  });
});
