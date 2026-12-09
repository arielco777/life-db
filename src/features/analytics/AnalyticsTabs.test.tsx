// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { Route, Routes, useLocation } from 'react-router-dom';
import { AnalyticsPage } from './AnalyticsPage';
import { renderWithApp } from '../../../tests/render';
import type { setup } from '../../../tests/helpers';
import { DEFAULT_CATEGORY_IDS } from '@/domain/ids';

type Repos = Awaited<ReturnType<typeof setup>>['repos'];

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 7, 31, 12, 0) }));
afterEach(() => vi.useRealTimers());

function Where() {
  const l = useLocation();
  return <output aria-label="url">{l.pathname + l.search}</output>;
}
const url = () => screen.getByLabelText('url').textContent;

/** Health: Swim, Run; Learning: French; no category: Coffee. Settings order puts Health first. */
async function seed(repos: Repos) {
  const { health, learning } = DEFAULT_CATEGORY_IDS;
  await repos.habits.create({
    name: 'French',
    type: 'boolean',
    startDate: '2026-01-01',
    categoryId: learning,
  });
  await repos.habits.create({ name: 'Swim', type: 'boolean', startDate: '2026-01-01', categoryId: health });
  await repos.habits.create({ name: 'Run', type: 'boolean', startDate: '2026-01-01', categoryId: health });
  await repos.habits.create({ name: 'Coffee', type: 'number', startDate: '2026-01-01' });
  await repos.goals.create({ title: 'Learn French' });
}

async function open(route: string, more?: (repos: Repos) => Promise<unknown>) {
  return renderWithApp(
    async ({ repos }) => {
      await repos.settings.set('date_format', 'yyyy-MM-dd');
      await seed(repos);
      await more?.(repos);
      return (
        <main>
          <Routes>
            <Route path="/analytics" element={<AnalyticsPage />} />
          </Routes>
          <Where />
        </main>
      );
    },
    { route },
  );
}

const tab = (name: string) => screen.getByRole('tab', { name });
const cards = () =>
  screen
    .queryAllByRole('article')
    .map(
      (a) =>
        a.getAttribute('aria-labelledby') &&
        document.getElementById(a.getAttribute('aria-labelledby')!)!.textContent,
    );

describe('Analytics tabs (tasks 34.1, 34.2, ANL-8)', () => {
  it('opens on Overview with What changed and no period picker; Goals has no picker either', async () => {
    const { user } = await open('/analytics');
    // No duties: no Duties tab (it stays only while duties load).
    await waitFor(() =>
      expect(screen.getAllByRole('tab').map((t) => [t.textContent, t.getAttribute('aria-selected')])).toEqual(
        [
          ['Overview', 'true'],
          ['Connections', 'false'],
          ['Habits', 'false'],
          ['Goals', 'false'],
        ],
      ),
    );
    expect(await screen.findByRole('region', { name: 'What changed' })).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Period' })).toBeNull();
    await user.click(tab('Goals'));
    expect(url()).toBe('/analytics?tab=goals');
    expect(await screen.findByRole('table', { name: /^Goals with status/ })).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Period' })).toBeNull();
    // Only the selected panel is mounted.
    expect(screen.queryByRole('region', { name: 'What changed' })).toBeNull();
  });

  it('←/→, Home and End move between tabs with a roving tabindex', async () => {
    const { user } = await open('/analytics', (r) =>
      r.duties.saveDay('sat', [{ title: 'Mop' }], '2026-08-01'),
    );
    await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(5));
    tab('Overview').focus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(tab('Habits')).toHaveFocus();
    expect(tab('Habits')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('tab').map((t) => t.tabIndex)).toEqual([-1, -1, 0, -1, -1]);
    expect(screen.getByRole('tabpanel', { name: 'Habits' })).toBeInTheDocument();
    await user.keyboard('{End}');
    expect(tab('Goals')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(tab('Overview')).toHaveFocus();
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(tab('Duties')).toHaveFocus();
    expect(url()).toBe('/analytics?tab=duties');
    // Duties has the period picker.
    expect(screen.getByRole('radiogroup', { name: 'Period' })).toBeInTheDocument();
    await user.keyboard('{Home}');
    expect(tab('Overview')).toHaveAttribute('aria-selected', 'true');
  });

  it('Habits: a category dropdown with All, used categories in order, then No category', async () => {
    const { user } = await open('/analytics?tab=habits');
    await waitFor(() => expect(cards()).toEqual(['French', 'Swim', 'Run', 'Coffee']));
    const select = screen.getByLabelText('Category');
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['All', 'Health', 'Learning', 'No category']);
    await user.selectOptions(select, 'Health');
    expect(cards()).toEqual(['Swim', 'Run']);
    expect(url()).toBe(`/analytics?tab=habits&category=${DEFAULT_CATEGORY_IDS.health}`);
    await user.selectOptions(select, 'No category');
    expect(cards()).toEqual(['Coffee']);
    expect(url()).toBe('/analytics?tab=habits&category=none');
  });

  it('switching tabs keeps the period; the category stays on Habits only', async () => {
    const { user } = await open(
      `/analytics?period=month&from=2026-07-01&tab=habits&category=${DEFAULT_CATEGORY_IDS.health}`,
    );
    await waitFor(() => expect(cards()).toEqual(['Swim', 'Run']));
    await user.click(screen.getByRole('button', { name: 'Previous period' }));
    expect(url()).toBe(
      `/analytics?period=month&from=2026-06-01&tab=habits&category=${DEFAULT_CATEGORY_IDS.health}`,
    );
    await user.click(tab('Overview'));
    expect(url()).toBe('/analytics?period=month&from=2026-06-01&tab=overview');
    await user.click(tab('Habits'));
    expect(screen.getByRole('radiogroup', { name: 'Period' }).closest('.period-picker')).toHaveTextContent(
      'June 2026',
    );
  });

  it('falls back: an unknown tab is Overview; a category with nothing in the period is All', async () => {
    await open('/analytics?tab=nope');
    expect(await screen.findByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  });

  it('a category with no habits in the period shows them all', async () => {
    await open(`/analytics?tab=habits&category=${DEFAULT_CATEGORY_IDS.work}`);
    await waitFor(() => expect(cards()).toEqual(['French', 'Swim', 'Run', 'Coffee']));
    expect(screen.getByLabelText('Category')).toHaveValue('');
  });

  it('passes axe on each tab', async () => {
    const { user } = await open('/analytics', (r) =>
      r.duties.saveDay('sat', [{ title: 'Mop' }], '2026-08-01'),
    );
    for (const name of ['Overview', 'Connections', 'Habits', 'Duties', 'Goals']) {
      await user.click(await screen.findByRole('tab', { name }));
      await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
      const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
      expect(r.violations.map((v) => `${name}: ${v.id}`)).toEqual([]);
    }
  });
});
