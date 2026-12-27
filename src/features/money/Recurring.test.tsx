// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { Route, Routes } from 'react-router-dom';
import { MoneyRoutes } from './MoneyPage';
import { nextDueChoices } from './RecurringDialog';
import { aboutMonthly, NO_ITEMS } from './RecurringTab';
import { renderWithApp } from '../../../tests/render';
import type { setup } from '../../../tests/helpers';
import { MenuBadge, MoneyBadge } from '@/app/Navigation';
import { DEFAULT_MONEY_CATEGORY_IDS as CAT } from '@/domain/ids';
import type { RecurringItem } from '@/domain/types';

type Repos = Awaited<ReturnType<typeof setup>>['repos'];

// Friday, August 14, 2026: the same logical day as the repositories' clock.
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 7, 14, 12, 0) }));
afterEach(() => vi.useRealTimers());

const ids: Record<string, string> = {};

async function open(seed?: (repos: Repos) => Promise<void>, route = '/money') {
  return renderWithApp(
    async ({ repos }) => {
      ids.checking = (
        await repos.accounts.create({
          name: 'Checking',
          kind: 'checking',
          openingBalanceCents: 100000,
          openingDate: '2026-01-01',
        })
      ).id;
      await seed?.(repos);
      return (
        <main>
          <nav aria-label="Badges">
            <span data-testid="money-badge">
              Money
              <MoneyBadge />
            </span>
            <button type="button">
              Menu
              <MenuBadge />
            </button>
          </nav>
          <Routes>
            <Route path="/money/*" element={<MoneyRoutes />} />
          </Routes>
        </main>
      );
    },
    { route },
  );
}

/** Rent: monthly, due Jun 1 (three occurrences missed). Phone: due today. Netflix: due Aug 18. */
async function seedDue(repos: Repos) {
  const item = (name: string, amountCents: number, firstDate: string, nextDue: string) =>
    repos.recurringItems.create({
      name,
      type: 'expense',
      amountCents,
      accountId: ids.checking!,
      categoryId: CAT.housing,
      frequency: 'monthly',
      firstDate,
      nextDue,
    });
  ids.rent = (await item('Rent', 165000, '2026-01-01', '2026-06-01')).id;
  ids.phone = (await item('Phone', 4500, '2026-01-14', '2026-08-14')).id;
  ids.netflix = (await item('Netflix', 1549, '2026-01-18', '2026-08-18')).id;
  await item('Gym', 4000, '2026-01-28', '2026-08-28'); // not within 7 days
}

const dialog = () => screen.getByRole('dialog');

describe('Recurring rules shown in the UI', () => {
  it('sums monthly amounts to the dollar (MNY-16)', () => {
    const items = [
      { frequency: 'monthly', amountCents: 165000 },
      { frequency: 'weekly', amountCents: 10000 }, // 433.33 a month
      { frequency: 'yearly', amountCents: 72000 }, // 60 a month
    ] as RecurringItem[];
    expect(aboutMonthly(items)).toBe('about $2,143 a month');
  });

  it('offers occurrences around the default as Next due', () => {
    const rent = { frequency: 'monthly' as const, firstDate: '2026-01-31' };
    expect(nextDueChoices(rent, '2026-08-14')).toEqual([
      '2026-06-30',
      '2026-07-31',
      '2026-08-31',
      '2026-09-30',
      '2026-10-31',
      '2026-11-30',
      '2026-12-31',
      '2027-01-31',
      '2027-02-28',
    ]);
    // A schedule starting later: nothing before its first date.
    expect(nextDueChoices({ frequency: 'yearly', firstDate: '2026-10-05' }, '2026-08-14')[0]).toBe(
      '2026-10-05',
    );
  });
});

describe('Due list and badges (MNY-17, NAV-7)', () => {
  it('shows what is due with +N more due, and coming up; the badges count what is due', async () => {
    const { container } = await open(seedDue);
    const due = await screen.findByRole('list', { name: 'Due now' });
    expect(
      within(due)
        .getAllByRole('listitem')
        .map((li) => li.querySelector('.grow')!.textContent),
    ).toEqual(['Rent · $1,650.00 · due Jun 1 · +2 more due', 'Phone · $45.00 · due Aug 14']);
    const coming = screen.getByRole('list', { name: 'Coming up' });
    expect(within(coming).getAllByRole('listitem')).toHaveLength(1);
    expect(within(coming).getByRole('button', { name: 'Record Netflix, due Aug 18' })).toBeInTheDocument();
    expect(within(coming).queryByRole('button', { name: /Skip/ })).toBeNull();

    expect(screen.getByTestId('money-badge')).toHaveTextContent('Money2, 2 recurring items due');
    expect(screen.getByRole('button', { name: /^Menu/ })).toHaveAccessibleName('Menu, 2 recurring items due');
    expect((await axe.run(container)).violations).toEqual([]);
  });

  it('records with a changed amount and moves the item on; the badge goes down', async () => {
    const { user, repos } = await open(seedDue);
    await user.click(await screen.findByRole('button', { name: 'Record Rent, due Jun 1' }));
    expect(screen.getByRole('heading', { name: 'Record Rent · due Jun 1' })).toBeInTheDocument();
    expect(within(dialog()).getByLabelText('Amount')).toHaveValue('1650.00');
    expect(within(dialog()).getByLabelText('Date')).toHaveValue('2026-06-01');
    expect(within(dialog()).getByLabelText(/^Description/)).toHaveValue('Rent');
    expect(within(dialog()).getByLabelText(/^Recurring item/)).toBeDisabled();
    expect(within(dialog()).queryByRole('button', { name: 'Save and add another' })).toBeNull();
    await user.clear(within(dialog()).getByLabelText('Amount'));
    await user.type(within(dialog()).getByLabelText('Amount'), '1700{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect((await repos.recurringItems.get(ids.rent!))!.nextDue).toBe('2026-07-01');
    const { rows } = await repos.transactions.list({}, { limit: 10, offset: 0 });
    expect(rows.map((t) => [t.amountCents, t.date, t.recurringId])).toEqual([
      [170000, '2026-06-01', ids.rent],
    ]);
    expect(
      await within(screen.getByRole('list', { name: 'Due now' })).findByText(/^Rent/, { selector: 'strong' }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('list', { name: 'Due now' }).querySelector('.grow')).toHaveTextContent(
        'Rent · $1,650.00 · due Jul 1 · +1 more due',
      ),
    );
  });

  it('records a coming-up item early, dated today', async () => {
    const { user, repos } = await open(seedDue);
    await user.click(await screen.findByRole('button', { name: 'Record Netflix, due Aug 18' }));
    expect(within(dialog()).getByLabelText('Date')).toHaveValue('2026-08-14');
    await user.click(within(dialog()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await repos.recurringItems.get(ids.netflix!))!.nextDue).toBe('2026-09-18');
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Coming up' })).toBeNull());
  });

  it('skips with a toast; a stale record or skip writes nothing and says so', async () => {
    const { user, repos } = await open(seedDue);
    await user.click(await screen.findByRole('button', { name: 'Skip Phone, due Aug 14' }));
    expect(await screen.findByText('Skipped Phone for Aug 14.')).toBeInTheDocument();
    expect((await repos.recurringItems.get(ids.phone!))!.nextDue).toBe('2026-09-14');
    await waitFor(() => expect(screen.getByTestId('money-badge')).toHaveTextContent('1 recurring item due'));

    // Another view records Rent's Jun 1 while this one still shows it.
    await user.click(screen.getByRole('button', { name: 'Record Rent, due Jun 1' }));
    await repos.recurringItems.skip(ids.rent!, '2026-06-01');
    await user.click(within(dialog()).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Rent was already recorded for Jun 1.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((await repos.transactions.list({}, { limit: 10, offset: 0 })).total).toBe(0);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Record Rent, due Jul 1' })).toBeInTheDocument(),
    );
  });
});

describe('Recurring tab (MNY-15, MNY-16)', () => {
  it('starts empty; adds an item with its schedule, next due and the monthly sum', async () => {
    const { user, repos, container } = await open(undefined, '/money?tab=recurring');
    expect(await screen.findByText(NO_ITEMS)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '+ Add recurring item' }));
    expect(within(dialog()).getByLabelText('Name')).toHaveFocus();
    await user.type(within(dialog()).getByLabelText('Name'), 'Rent');
    await user.type(within(dialog()).getByLabelText('Usual amount'), '1,650');
    await user.selectOptions(within(dialog()).getByLabelText('Category'), 'Housing');
    await user.clear(within(dialog()).getByLabelText('First date'));
    await user.type(within(dialog()).getByLabelText('First date'), '2026-01-01');
    // Checking is the only account, so it's chosen; next due defaults to Sep 1.
    expect(within(dialog()).getByLabelText('Account')).toHaveDisplayValue('Checking');
    expect(within(dialog()).getByLabelText('Next due')).toHaveDisplayValue('Sep 1, 2026');
    expect((await axe.run(container)).violations).toEqual([]);
    // This month's rent is already paid: next due stays Sep 1. Pick Aug 1 instead to record it.
    await user.selectOptions(within(dialog()).getByLabelText('Next due'), 'Aug 1, 2026');
    await user.click(within(dialog()).getByRole('button', { name: 'Add item' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const table = await screen.findByRole('region', { name: 'Expenses' });
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent(
      'Rent$1,650.00Monthly on the 1stCheckingHousingAug 1',
    );
    expect(screen.getByText('Recurring expenses: about $1,650 a month')).toBeInTheDocument();
    expect((await repos.recurringItems.list())[0]).toMatchObject({
      nextDue: '2026-08-01',
      frequency: 'monthly',
    });
  });

  it('stops, resumes and deletes with the usage count', async () => {
    const { user, repos } = await open(async (r) => {
      await seedDue(r);
      await r.recurringItems.record(ids.rent!, '2026-06-01', {
        type: 'expense',
        amountCents: 165000,
        date: '2026-06-01',
        accountId: ids.checking!,
        recurringId: ids.rent!,
      });
    }, '/money?tab=recurring');
    const table = await screen.findByRole('region', { name: 'Expenses' });
    await user.click(within(table).getByRole('button', { name: 'Gym' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Stopped (1)')).toBeInTheDocument();
    expect(within(table).queryByRole('button', { name: 'Gym' })).toBeNull();

    await user.click(screen.getByText('Stopped (1)'));
    await user.click(
      within(screen.getByRole('region', { name: 'Stopped' })).getByRole('button', { name: 'Gym' }),
    );
    await user.click(within(dialog()).getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(screen.queryByText('Stopped (1)')).toBeNull());
    expect(
      (await repos.recurringItems.get((await repos.recurringItems.list()).find((i) => i.name === 'Gym')!.id))!
        .nextDue,
    ).toBe('2026-08-28');

    await user.click(within(table).getByRole('button', { name: 'Rent' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Delete' }));
    const confirm = screen.getByRole('alertdialog', { name: 'Delete Rent?' });
    expect(confirm).toHaveTextContent('Its recorded transaction is kept and still counts as recurring.');
    await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(within(table).queryByRole('button', { name: 'Rent' })).toBeNull());
    const [kept] = (await repos.transactions.list({}, { limit: 10, offset: 0 })).rows;
    expect(kept!.recurringId).toBe(ids.rent);
  });

  it('a schedule edit moves next due to the first occurrence on or after today', async () => {
    const { user, repos } = await open(seedDue, '/money?tab=recurring');
    const table = await screen.findByRole('region', { name: 'Expenses' });
    await user.click(within(table).getByRole('button', { name: 'Rent' }));
    expect(within(dialog()).getByLabelText('Next due')).toHaveDisplayValue('Jun 1, 2026');
    await user.selectOptions(within(dialog()).getByLabelText('Repeats'), 'Every week');
    expect(within(dialog()).getByLabelText('Next due')).toHaveDisplayValue('Aug 20, 2026');
    await user.click(within(dialog()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await repos.recurringItems.get(ids.rent!))!).toMatchObject({
      frequency: 'weekly',
      nextDue: '2026-08-20',
    });
    expect(within(table).getByRole('row', { name: /Rent/ })).toHaveTextContent('Weekly on Thursdays');
  });
});
