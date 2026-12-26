// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { Route, Routes, useLocation } from 'react-router-dom';
import { EMPTY_TIMELINE, NOTHING_MATCHES, TimelinePage } from './TimelinePage';
import { renderWithApp } from '../../../tests/render';
import type { setup } from '../../../tests/helpers';
import { DEFAULT_CATEGORY_IDS } from '@/domain/ids';
import { eachDay } from '@/domain/services/dates';

type Repos = Awaited<ReturnType<typeof setup>>['repos'];

// Monday, August 31, 2026.
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 7, 31, 12, 0) }));
afterEach(() => vi.useRealTimers());

const ids: Record<string, string> = {};

/** Run (Health): every day May 3 – Jun 5, 2025. Water (no category). A trip, an old trip, a goal. */
async function seed(repos: Repos) {
  const run = await repos.habits.create({
    name: 'Run',
    type: 'boolean',
    startDate: '2024-03-14',
    categoryId: DEFAULT_CATEGORY_IDS.health,
  });
  ids.run = run.id;
  for (const d of eachDay({ from: '2025-05-03', to: '2025-06-05' })) await repos.entries.set(run.id, d, 1);
  ids.water = (await repos.habits.create({ name: 'Water', type: 'number', startDate: '2026-01-01' })).id;
  ids.trip = (
    await repos.events.create({
      name: 'Trip',
      startDate: '2026-06-03',
      endDate: '2026-06-10',
      tagIds: [],
    })
  ).id;
  await repos.events.create({ name: 'Old trip', startDate: '2023-05-01', tagIds: [] });
  const goal = await repos.goals.create({
    title: 'Read 20 books',
    startDate: '2026-02-01',
    categoryId: DEFAULT_CATEGORY_IDS.health,
  });
  ids.goal = goal.id;
  const m = await repos.goals.addMilestone(goal.id, { title: 'Book 10' });
  await repos.goals.setMilestoneDone(m.id, true);
  const gone = await repos.goals.create({ title: 'Deleted goal', startDate: '2026-03-01' });
  await repos.goals.remove(gone.id);
}

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.search}</output>;
}

async function open(route = '/timeline', withData = true) {
  const app = await renderWithApp(
    async ({ repos }) => {
      await repos.settings.set('date_format', 'yyyy-MM-dd');
      if (withData) await seed(repos);
      return (
        <main>
          <Routes>
            <Route path="/timeline" element={<TimelinePage />} />
          </Routes>
          <Where />
        </main>
      );
    },
    { route },
  );
  await waitFor(() => expect(screen.queryByText('Loading…')).not.toBeInTheDocument(), { timeout: 5000 });
  return app;
}

const years = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
const year = (y: string) => screen.getByRole('region', { name: y });

describe('the Timeline page (TIME-1..9)', () => {
  it('says so when there is nothing yet', async () => {
    await open('/timeline', false);
    expect(screen.getByText(EMPTY_TIMELINE)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('lists items under year and month headings, this year and last first', async () => {
    await open();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Timeline');
    expect(years()).toEqual(['2026', '2025']);
    const y2026 = year('2026');
    expect(
      within(y2026)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(['August', 'June', 'February', 'January']);
    const june = within(y2026).getByRole('list', { name: 'June' });
    expect(within(june).getByRole('listitem')).toHaveTextContent(
      '06-03✦ EventTrip · 2026-06-03 – 2026-06-10',
    );
    const august = within(y2026).getByRole('list', { name: 'August' });
    expect(within(august).getByRole('listitem')).toHaveTextContent(
      'Goal' + 'Book 10 · milestone of Read 20 books',
    );
    expect(within(y2026).getByRole('list', { name: 'January' })).toHaveTextContent('HabitStarted Water');
    expect(screen.queryByText(/Deleted goal/)).toBeNull();
  });

  it('links each subject to its page; records to the habit history', async () => {
    await open();
    expect(screen.getByRole('link', { name: 'Trip' })).toHaveAttribute('href', `/events/${ids.trip}`);
    const goalLinks = screen.getAllByRole('link', { name: 'Read 20 books' });
    expect(goalLinks.every((l) => l.getAttribute('href') === `/goals/${ids.goal}`)).toBe(true);
    expect(screen.getByRole('link', { name: 'Water' })).toHaveAttribute('href', `/habits/${ids.water}`);
    const streak = screen.getByText(/streak: 34 days/).closest('li')!;
    expect(streak).toHaveTextContent('06-05★ RecordLongest Run streak: 34 days, 2025-05-03 – 2025-06-05');
    expect(within(streak).getByRole('link', { name: 'Run' })).toHaveAttribute(
      'href',
      `/habits/${ids.run}#history`,
    );
  });

  it('shows earlier years one at a time with the button', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Show earlier years' }));
    expect(years()).toEqual(['2026', '2025', '2024']);
    expect(within(year('2024')).getByRole('list', { name: 'March' })).toHaveTextContent('Started Run');
    await user.click(screen.getByRole('button', { name: 'Show earlier years' }));
    expect(years()).toEqual(['2026', '2025', '2024', '2023']);
    expect(screen.queryByRole('button', { name: 'Show earlier years' })).toBeNull();
  });

  it('filters by kind and category, kept in the URL', async () => {
    const { user } = await open();
    const box = (name: string) => screen.getByRole('checkbox', { name });
    expect(
      ['Events', 'Goals', 'Habits', 'Records', 'Changes'].every((k) => (box(k) as HTMLInputElement).checked),
    ).toBe(true);
    await user.click(box('Events'));
    expect(screen.queryByRole('link', { name: 'Trip' })).toBeNull();
    expect(screen.getByTestId('where')).toHaveTextContent('?kinds=goals,habits,records,changes');

    const category = screen.getByLabelText('Category');
    expect(
      within(category)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['All', 'Health', 'No category']);
    await user.selectOptions(category, 'No category');
    expect(screen.getByRole('link', { name: 'Water' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Read 20 books' })).toBeNull();
    expect(screen.getByTestId('where')).toHaveTextContent('category=none');

    await user.click(box('Events'));
    expect(screen.getByTestId('where')).not.toHaveTextContent('kinds');
  });

  it('restores the filters from the URL, and says when nothing matches', async () => {
    await open(`/timeline?kinds=goals&category=${DEFAULT_CATEGORY_IDS.health}`);
    expect((screen.getByRole('checkbox', { name: 'Goals' }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('checkbox', { name: 'Events' }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByLabelText('Category')).toHaveValue(DEFAULT_CATEGORY_IDS.health);
    expect(screen.getAllByRole('link').every((l) => l.textContent === 'Read 20 books')).toBe(true);
  });

  it('says when the filters leave nothing', async () => {
    // Events have no category, so Health leaves nothing.
    await open(`/timeline?kinds=events&category=${DEFAULT_CATEGORY_IDS.health}`);
    expect(screen.getByText(NOTHING_MATCHES)).toBeInTheDocument();
  });

  it('passes axe', async () => {
    await open();
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual(
      [],
    );
  });
});
