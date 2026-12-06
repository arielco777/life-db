// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { Route, Routes } from 'react-router-dom';
import { DutiesPage } from './DutiesPage';
import { renderWithApp } from '../../../tests/render';
import type { setup } from '../../../tests/helpers';

type Repos = Awaited<ReturnType<typeof setup>>['repos'];

// Saturday, December 12, 2026, 10:00. Only Date is faked: timers stay real for the UI.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 12, 10, 0) });
});
afterEach(() => vi.useRealTimers());

const SAT = '2026-12-12';
const EARLIER = '2026-11-01';

async function open(seed?: (repos: Repos) => Promise<void>) {
  return renderWithApp(
    async ({ repos }) => {
      await seed?.(repos);
      return (
        <main>
          <Routes>
            <Route path="/duties" element={<DutiesPage />} />
          </Routes>
        </main>
      );
    },
    { route: '/duties' },
  );
}

const card = (weekday: string) => screen.getByRole('region', { name: weekday });

describe('Duties page (tasks 21.1–21.5)', () => {
  it('starts empty, then creates a day: Enter adds a row, a pasted list splits into rows (DUTY-1, DUTY-2)', async () => {
    const { user, repos } = await open();
    await user.click(await screen.findByRole('button', { name: 'New duties' }));
    const dialog = screen.getByRole('dialog', { name: 'New duties' });
    // Today's weekday, since it has no duties yet.
    expect(within(dialog).getByLabelText('Day')).toHaveValue('sat');

    await user.type(within(dialog).getByLabelText('Duty 1'), 'Clean the bathroom{Enter}');
    expect(within(dialog).getByLabelText('Duty 2')).toHaveFocus();
    fireEvent.paste(within(dialog).getByLabelText('Duty 2'), {
      clipboardData: { getData: () => '- Clean the kitchen\n\n- Mop the apartment\nWash clothes\n' },
    });
    expect(
      within(dialog)
        .getAllByRole('textbox')
        .map((i) => (i as HTMLInputElement).value),
    ).toEqual(['Clean the bathroom', 'Clean the kitchen', 'Mop the apartment', 'Wash clothes']);
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const sat = card('Saturday');
    expect(within(sat).getByText('Today')).toBeInTheDocument();
    expect(within(sat).getByLabelText('0 of 4 done')).toBeInTheDocument();
    expect(sat).toHaveClass('is-today');
    expect((await repos.duties.list()).map((d) => d.title)).toEqual([
      'Clean the bathroom',
      'Clean the kitchen',
      'Mop the apartment',
      'Wash clothes',
    ]);
  });

  it('checks today’s duties at once, and saves them (DUTY-7, NFR-17)', async () => {
    const { user, repos } = await open(async (r) => {
      await r.duties.saveDay('sat', [{ title: 'Bathroom' }, { title: 'Kitchen' }], EARLIER);
    });
    const sat = await screen.findByRole('region', { name: 'Saturday' });
    await user.click(within(sat).getByRole('checkbox', { name: 'Bathroom' }));
    expect(within(sat).getByRole('checkbox', { name: 'Bathroom' })).toBeChecked();
    expect(within(sat).getByLabelText('1 of 2 done')).toBeInTheDocument();
    await waitFor(async () => expect(await repos.duties.checks(SAT, SAT)).toHaveLength(1));
    await user.click(within(sat).getByRole('checkbox', { name: 'Bathroom' }));
    await waitFor(async () => expect(await repos.duties.checks(SAT, SAT)).toHaveLength(0));
  });

  it('shows yesterday open for late checks, upcoming days read-only, and last week’s misses (DUTY-6..8)', async () => {
    const { user } = await open(async (r) => {
      await r.duties.saveDay('fri', [{ title: 'Groceries' }], EARLIER);
      await r.duties.saveDay('wed', [{ title: 'Bins' }], EARLIER);
      const [mop, laundry] = await r.duties.saveDay('sat', [{ title: 'Mop' }, { title: 'Laundry' }], EARLIER);
      // Last Saturday: Mop done, Laundry missed. Checks are recorded on their own day.
      await r.duties.setCheck(mop!.id, '2026-12-05', true, '2026-12-05');
      void laundry;
    });
    const fri = await screen.findByRole('region', { name: 'Friday' });
    expect(within(fri).getByText('Yesterday · late until tonight')).toBeInTheDocument();
    expect(fri).toHaveClass('is-yesterday');
    await user.click(within(fri).getByRole('checkbox', { name: 'Groceries' }));
    expect(within(fri).getByText('late')).toBeInTheDocument();

    const wed = card('Wednesday');
    expect(within(wed).getByText(/^Next: /)).toBeInTheDocument();
    expect(within(wed).getByRole('checkbox', { name: 'Bins' })).toBeDisabled();

    const sat = card('Saturday');
    const items = within(sat).getAllByRole('listitem');
    expect(within(items[0]!).queryByText('Missed last week')).toBeNull();
    expect(within(items[1]!).getByText('Missed last week')).toBeInTheDocument();
  });

  it('orders cards from the week start and sizes the grid to them (DUTY-5)', async () => {
    await open(async (r) => {
      await r.settings.set('week_start', 'sun');
      await r.duties.saveDay('mon', [{ title: 'Plan' }], EARLIER);
      await r.duties.saveDay('sun', [{ title: 'Rest' }], EARLIER);
      await r.duties.saveDay('sat', [{ title: 'Clean' }], EARLIER);
    });
    await screen.findByRole('region', { name: 'Saturday' });
    await waitFor(() =>
      expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
        'Sunday',
        'Monday',
        'Saturday',
      ]),
    );
    const grid = document.querySelector('.duty-grid') as HTMLElement;
    expect(grid.style.getPropertyValue('--duty-cards')).toBe('3');
  });

  it('a new list for a weekday that has duties edits that day instead (DUTY-1)', async () => {
    const { user } = await open(async (r) => {
      await r.duties.saveDay('sat', [{ title: 'Mop' }], EARLIER);
      await r.duties.saveDay('sun', [{ title: 'Rest' }], EARLIER);
    });
    await user.click(await screen.findByRole('button', { name: '+ New duties' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Duty 1'), 'Water plants');
    await user.selectOptions(within(dialog).getByLabelText('Day'), 'sat');
    expect(within(dialog).getByText('Saturday already has duties. You’re editing it.')).toBeInTheDocument();
    expect(
      within(dialog)
        .getAllByRole('textbox')
        .map((i) => (i as HTMLInputElement).value),
    ).toEqual(['Mop', 'Water plants']);
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(card('Saturday')).getAllByRole('checkbox')).toHaveLength(2);
  });

  it('removing duties in the editor asks first, naming them (DUTY-4)', async () => {
    const { user } = await open(async (r) => {
      await r.duties.saveDay('sat', [{ title: 'Mop' }, { title: 'Laundry' }], EARLIER);
    });
    await user.click(await screen.findByRole('button', { name: 'Saturday: more actions' }));
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit Saturday' });
    await user.click(within(dialog).getByRole('button', { name: 'Remove Laundry' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    const confirm = screen.getByRole('alertdialog', { name: 'Remove 1 duty?' });
    expect(within(confirm).getByText('Laundry')).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      within(card('Saturday'))
        .getAllByRole('checkbox')
        .map((c) => c.closest('label')!.textContent),
    ).toEqual(['Mop']);
  });

  it('moving a day onto one with duties asks, then joins them on one card (DUTY-3)', async () => {
    const { user, repos } = await open(async (r) => {
      await r.duties.saveDay('sat', [{ title: 'Mop' }, { title: 'Laundry' }], EARLIER);
      await r.duties.saveDay('sun', [{ title: 'Rest' }], EARLIER);
    });
    await user.click(await screen.findByRole('button', { name: 'Saturday: more actions' }));
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Day'), 'sun');
    expect(within(dialog).getByText(/Moves these duties to Sunday, after its 1 duty/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await user.click(
      screen
        .getByRole('alertdialog', { name: 'Sunday already has 1 duty. Add these 2 to it?' })
        .querySelector('button:not(.secondary)')!,
    );
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Saturday' })).toBeNull());
    const list = await repos.duties.list();
    expect(list.map((d) => [d.weekday, d.title, d.countsFrom])).toEqual([
      ['sun', 'Rest', EARLIER],
      ['sun', 'Mop', SAT],
      ['sun', 'Laundry', SAT],
    ]);
  });

  it('deletes a day from its menu after confirming (DUTY-4)', async () => {
    const { user } = await open(async (r) => {
      await r.duties.saveDay('sat', [{ title: 'Mop' }, { title: 'Laundry' }], EARLIER);
    });
    await user.click(await screen.findByRole('button', { name: 'Saturday: more actions' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    const confirm = screen.getByRole('alertdialog', {
      name: 'Delete Saturday’s 2 duties and their history?',
    });
    await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('button', { name: 'New duties' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Saturday' })).toBeNull();
  });

  it('passes axe with cards and with the editor open', async () => {
    const { user } = await open(async (r) => {
      await r.duties.saveDay('sat', [{ title: 'Mop' }], EARLIER);
      await r.duties.saveDay('fri', [{ title: 'Groceries' }], EARLIER);
    });
    await screen.findByRole('region', { name: 'Saturday' });
    const check = async () => {
      const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
      expect(
        r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
      ).toEqual([]);
    };
    await check();
    await user.click(screen.getByRole('button', { name: '+ New duties' }));
    await check();
  });

  // Hotfix: a Saturday duty created on Sunday has nothing to check yesterday.
  describe('created today for yesterday’s weekday', () => {
    beforeEach(() => vi.setSystemTime(new Date(2026, 11, 13, 10, 0))); // Sunday

    it('the card shows next Saturday, read-only, not “late until tonight”', async () => {
      await open(async (r) => {
        await r.duties.saveDay('sat', [{ title: 'Mop' }], '2026-12-13');
      });
      const sat = await screen.findByRole('region', { name: 'Saturday' });
      expect(within(sat).queryByText(/late until tonight/)).toBeNull();
      expect(within(sat).getByText(/^Next: /)).toBeInTheDocument();
      expect(within(sat).getByRole('checkbox', { name: 'Mop' })).toBeDisabled();
      expect(within(sat).queryByText(/starts next week/)).toBeNull();
    });

    it('next to older duties, yesterday stays open for them and the new one starts next week', async () => {
      const { user } = await open(async (r) => {
        await r.duties.saveDay('sat', [{ title: 'Laundry' }], '2026-11-01');
        const [laundry] = await r.duties.list();
        await r.duties.saveDay(
          'sat',
          [{ id: laundry!.id, title: 'Laundry' }, { title: 'Mop' }],
          '2026-12-13',
        );
      });
      const sat = await screen.findByRole('region', { name: 'Saturday' });
      expect(within(sat).getByText('Yesterday · late until tonight')).toBeInTheDocument();
      expect(within(sat).getByLabelText('0 of 1 done')).toBeInTheDocument();
      expect(within(sat).getByRole('checkbox', { name: 'Mop' })).toBeDisabled();
      expect(within(sat).getByRole('checkbox', { name: 'Mop' }).closest('li')).toHaveTextContent(
        'starts next week',
      );
      await user.click(within(sat).getByRole('checkbox', { name: 'Laundry' }));
      expect(await within(sat).findByText('late')).toBeInTheDocument();
    });
  });
});
