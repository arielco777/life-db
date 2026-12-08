// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { DayRoute } from './DayPage';
import { renderWithApp } from '../../../tests/render';
import { setup } from '../../../tests/helpers';
import { isLoggableOn, withYesterday } from '@/domain/services/schedule';
import { MonthRoute } from '@/features/month/MonthPage';

// The test repositories' clock and the UI's both say Friday, August 14, 2026, noon.
const TODAY = '2026-08-14';
const YESTERDAY = '2026-08-13';
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 7, 14, 12, 0) }));
afterEach(() => vi.useRealTimers());

const daily = { type: 'daily' } as const;

describe('ENT-6: yesterday for a habit that starts today (task 32.6)', () => {
  it('isLoggableOn: yesterday only, and only while the habit starts today', () => {
    const h = { startDate: TODAY, frequency: daily };
    expect(isLoggableOn(h, YESTERDAY, TODAY)).toBe(true);
    expect(isLoggableOn(h, '2026-08-12', TODAY)).toBe(false);
    // Started yesterday already: nothing earlier opens up.
    expect(isLoggableOn({ startDate: YESTERDAY, frequency: daily }, '2026-08-12', TODAY)).toBe(false);
    expect(withYesterday({ startDate: '2026-08-10' }, TODAY)).toEqual({ startDate: '2026-08-10' });
  });

  it('logging yesterday moves the start date; clearing it leaves the date there', async () => {
    const { repos } = await setup(`${TODAY}T12:00:00`);
    const h = await repos.habits.create({ name: 'Read', type: 'boolean', startDate: TODAY });
    expect((await repos.habits.activeOn({ from: YESTERDAY, to: YESTERDAY })).map((x) => x.id)).toEqual([
      h.id,
    ]);
    expect(await repos.habits.activeOn({ from: '2026-08-12', to: '2026-08-12' })).toEqual([]);

    await repos.entries.set(h.id, YESTERDAY, 1);
    expect((await repos.habits.get(h.id))!.startDate).toBe(YESTERDAY);
    await repos.entries.clear(h.id, YESTERDAY);
    expect((await repos.habits.get(h.id))!.startDate).toBe(YESTERDAY);
  });

  it('an older habit’s start date never moves', async () => {
    const { repos } = await setup(`${TODAY}T12:00:00`);
    const h = await repos.habits.create({ name: 'Read', type: 'boolean', startDate: '2026-08-10' });
    await repos.entries.set(h.id, '2026-08-09', 1); // an import or a seed, not the UI
    expect((await repos.habits.get(h.id))!.startDate).toBe('2026-08-10');
  });

  it('the daily view shows it on yesterday, and logging there moves the start date', async () => {
    let read = '';
    const app = await renderWithApp(
      async ({ repos }) => {
        read = (await repos.habits.create({ name: 'Read', type: 'boolean', startDate: TODAY })).id;
        return (
          <Routes>
            <Route path="/day/:date?" element={<DayRoute />} />
          </Routes>
        );
      },
      { route: `/day/${YESTERDAY}` },
    );
    const row = (await screen.findByText('Read', { selector: '.habit-label' })).closest('li')!;
    // Shown like any active habit: scheduled, not dimmed.
    expect(row).not.toHaveClass('unscheduled');
    await app.user.click(within(row).getByRole('checkbox', { name: /Read/ }));
    await waitFor(async () => expect((await app.repos.habits.get(read))!.startDate).toBe(YESTERDAY));
  });

  it('two days back, it isn’t there (ENT-2)', async () => {
    await renderWithApp(
      async ({ repos }) => {
        await repos.habits.create({ name: 'Read', type: 'boolean', startDate: TODAY });
        await repos.habits.create({ name: 'Older', type: 'boolean', startDate: '2026-01-01' });
        return (
          <Routes>
            <Route path="/day/:date?" element={<DayRoute />} />
          </Routes>
        );
      },
      { route: '/day/2026-08-12' },
    );
    await screen.findByText('Older', { selector: '.habit-label' });
    expect(screen.queryByText('Read', { selector: '.habit-label' })).toBeNull();
  });

  it('the monthly grid opens yesterday’s cell, not the day before', async () => {
    await renderWithApp(
      async ({ repos }) => {
        await repos.habits.create({ name: 'Read', type: 'boolean', startDate: TODAY });
        return (
          <Routes>
            <Route path="/month/:ym?" element={<MonthRoute />} />
          </Routes>
        );
      },
      { route: '/month/2026-08' },
    );
    const rows = within(await screen.findByRole('grid')).getAllByRole('row');
    const cell = (day: number) => within(rows[day]!).getAllByRole('gridcell')[0]!;
    expect(cell(13)).not.toHaveClass('inactive');
    expect(cell(13)).not.toHaveClass('unscheduled');
    expect(cell(12)).toHaveClass('inactive');
  });
});
