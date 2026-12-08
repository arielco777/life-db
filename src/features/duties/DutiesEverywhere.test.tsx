// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { renderWithApp } from '../../../tests/render';
import type { setup } from '../../../tests/helpers';
import { App } from '@/app/App';

vi.mock('@/app/startup', () => ({ afterInteractive: () => {}, markInteractive: () => {} }));

type Repos = Awaited<ReturnType<typeof setup>>['repos'];

// Saturday, December 12, 2026, 10:00. Only Date is faked, so timers run normally.
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 12, 10, 0) }));
afterEach(() => vi.useRealTimers());

const LONG_AGO = '2026-11-01';

async function open(route: string, seed?: (repos: Repos) => Promise<unknown>) {
  return renderWithApp(
    async ({ repos }) => {
      await repos.settings.set('onboarding.completed', true);
      await seed?.(repos);
      return <App />;
    },
    { route },
  );
}

const cleaning = (r: Repos) =>
  r.duties.saveDay('sat', [{ title: 'Bathroom' }, { title: 'Kitchen' }, { title: 'Mop' }], LONG_AGO);
const section = () => screen.getByRole('region', { name: 'Duties' });
const navLink = () => screen.getByRole('link', { name: /^Duties/ });

describe('Duties in the daily view and the menu (tasks 22.1, 22.2)', () => {
  it('today: the checklist, what’s left, and a badge that follows every check', async () => {
    const { user } = await open('/day/2026-12-12', cleaning);
    await within(await screen.findByRole('region', { name: 'Duties' })).findByText('3 of 3 left today');
    await waitFor(() => expect(navLink()).toHaveAccessibleName('Duties, 3 duties left'));

    await user.click(within(section()).getByRole('checkbox', { name: 'Kitchen' }));
    expect(within(section()).getByText('2 of 3 left today')).toBeInTheDocument();
    expect(navLink()).toHaveAccessibleName('Duties, 2 duties left');

    for (const name of ['Bathroom', 'Mop'])
      await user.click(within(section()).getByRole('checkbox', { name }));
    expect(within(section()).getByText('All done today')).toBeInTheDocument();
    expect(navLink()).toHaveAccessibleName('Duties');
    expect(within(section()).getByRole('link', { name: 'All duties →' })).toHaveAttribute('href', '/duties');
  });

  it('today also offers yesterday’s unchecked duties, checked as late', async () => {
    const { user, repos } = await open('/day/2026-12-12', (r) =>
      r.duties.saveDay('fri', [{ title: 'Shop' }, { title: 'Bins' }], LONG_AGO),
    );
    const s = await screen.findByRole('region', { name: 'Duties' });
    expect(within(s).getByText('2 duties left from Friday, can still be done today')).toBeInTheDocument();
    await waitFor(() => expect(navLink()).toHaveAccessibleName('Duties, 2 duties left'));
    await user.click(within(s).getByRole('checkbox', { name: 'Shop' }));
    await waitFor(async () =>
      expect(await repos.duties.checks('2026-12-11', '2026-12-11')).toEqual([
        expect.objectContaining({ date: '2026-12-11', checkedOn: '2026-12-12' }),
      ]),
    );
    expect(navLink()).toHaveAccessibleName('Duties, 1 duty left');
  });

  it('other dates: past days are read-only, future ones upcoming, days without duties show nothing', async () => {
    const { user } = await open('/day/2026-12-05', async (r) => {
      const [bath] = await cleaning(r);
      await r.duties.setCheck(bath!.id, '2026-12-05', true, '2026-12-05');
    });
    const s = await screen.findByRole('region', { name: 'Duties' });
    expect(within(s).getByText('1 of 3 done')).toBeInTheDocument();
    expect(within(s).getByRole('checkbox', { name: 'Bathroom' })).toBeChecked();
    expect(within(s).getByRole('checkbox', { name: 'Kitchen' })).toBeDisabled();

    await user.click(screen.getByRole('link', { name: 'Next day' }));
    await screen.findByRole('heading', { level: 1, name: /December 6/ });
    expect(screen.queryByRole('region', { name: 'Duties' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Today' }));
    for (let i = 0; i < 7; i++) await user.click(screen.getByRole('link', { name: 'Next day' }));
    await screen.findByRole('heading', { level: 1, name: /December 19/ });
    expect(within(section()).getByText('Upcoming')).toBeInTheDocument();
    expect(within(section()).getByRole('checkbox', { name: 'Mop' })).toBeDisabled();
  });

  it('comes before the habits in the page (and focus) order, and passes axe', async () => {
    await open('/day/2026-12-12', async (r) => {
      await cleaning(r);
      await r.habits.create({ name: 'Read', type: 'boolean', startDate: '2026-01-01' });
    });
    const duty = await within(await screen.findByRole('region', { name: 'Duties' })).findByRole('checkbox', {
      name: 'Bathroom',
    });
    const habit = await screen.findByRole('checkbox', { name: /^Read/ });
    expect(duty.compareDocumentPosition(habit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual(
      [],
    );
  });
});

describe('Duties in Analytics (task 22.3, DUTY-13)', () => {
  it('is hidden without duties', async () => {
    await open('/analytics?tab=duties');
    // No Duties tab; a link to it falls back to Overview.
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true'),
    );
    expect(screen.queryByRole('tab', { name: 'Duties' })).toBeNull();
  });

  it('counts on time, late and missed for the period and the previous one, per weekday', async () => {
    await open('/analytics?period=month&tab=duties', async (r) => {
      const [bath, kitchen] = await r.duties.saveDay(
        'sat',
        [{ title: 'Bathroom' }, { title: 'Kitchen' }],
        LONG_AGO,
      );
      const [shop] = await r.duties.saveDay('wed', [{ title: 'Shop' }], LONG_AGO);
      const check = (id: string, date: string, on = date) => r.duties.setCheck(id, date, true, on);
      // December so far: Sat 5 on time, Wed 2 late, Wed 9 missed; today (Sat 12) not done yet.
      await check(bath!.id, '2026-12-05');
      await check(kitchen!.id, '2026-12-05');
      await check(shop!.id, '2026-12-02', '2026-12-03');
      // November (from the 1st): Saturdays 7, 14, 21, 28 and Wednesdays 4, 11, 18, 25, all missed but one.
      await check(bath!.id, '2026-11-28');
      await check(kitchen!.id, '2026-11-28');
    });
    const table = await screen.findByRole('table', { name: 'Duty stats' });
    const row = (name: string) =>
      within(table).getByRole('rowheader', { name }).closest('tr')!.querySelectorAll('td');
    const all = row('All duty days');
    expect(all[0]).toHaveTextContent('1 on time · 1 late · 1 missed, of 3');
    expect(all[1]).toHaveTextContent('1 on time · 0 late · 7 missed, of 8');
    expect(row('Saturday')[0]).toHaveTextContent('1 on time · 0 late · 0 missed, of 1');
    expect(row('Wednesday')[0]).toHaveTextContent('0 on time · 1 late · 1 missed, of 2');
  });
});

describe('duties created today in the daily view (hotfix)', () => {
  it('aren’t shown on earlier days, nor offered as left over from yesterday', async () => {
    vi.setSystemTime(new Date(2026, 11, 13, 10, 0)); // Sunday
    const { user } = await open('/day/2026-12-13', (r) =>
      r.duties.saveDay('sat', [{ title: 'Mop' }], '2026-12-13'),
    );
    await screen.findByRole('heading', { level: 1, name: /December 13/ });
    expect(screen.queryByRole('region', { name: 'Duties' })).toBeNull();
    await waitFor(() => expect(navLink()).toHaveAccessibleName('Duties'));
    await user.click(screen.getByRole('link', { name: 'Previous day' }));
    await screen.findByRole('heading', { level: 1, name: /December 12/ });
    expect(screen.queryByRole('region', { name: 'Duties' })).toBeNull();
    // From next Saturday on, it's there.
    for (let i = 0; i < 7; i++) await user.click(screen.getByRole('link', { name: 'Next day' }));
    await screen.findByRole('heading', { level: 1, name: /December 19/ });
    expect(within(section()).getByRole('checkbox', { name: 'Mop' })).toBeDisabled();
  });
});
