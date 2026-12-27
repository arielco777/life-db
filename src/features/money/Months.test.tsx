// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { Route, Routes, useLocation } from 'react-router-dom';
import { deleteCategoryText } from './ManageCategories';
import { MoneyRoutes } from './MoneyPage';
import { renderWithApp } from '../../../tests/render';
import type { setup } from '../../../tests/helpers';
import { DEFAULT_MONEY_CATEGORY_IDS as CAT } from '@/domain/ids';

type Repos = Awaited<ReturnType<typeof setup>>['repos'];

// Friday, August 14, 2026: the same logical day as the repositories' clock.
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 7, 14, 12, 0) }));
afterEach(() => vi.useRealTimers());

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}

const ids: Record<string, string> = {};

/** June to August: rent (recurring), groceries, dining out, uncategorized, pay, a transfer. */
async function seed(repos: Repos) {
  const checking = await repos.accounts.create({
    name: 'Checking',
    kind: 'checking',
    openingBalanceCents: 0,
    openingDate: '2026-01-01',
  });
  const savings = await repos.accounts.create({ name: 'Savings', kind: 'savings', openingBalanceCents: 0 });
  const rent = await repos.recurringItems.create({
    name: 'Rent',
    type: 'expense',
    amountCents: 150000,
    accountId: checking.id,
    categoryId: CAT.housing,
    frequency: 'monthly',
    firstDate: '2026-01-01',
    nextDue: '2026-09-01',
  });
  const phone = await repos.recurringItems.create({
    name: 'Phone',
    type: 'expense',
    amountCents: 5000,
    accountId: checking.id,
    categoryId: CAT.utilities,
    frequency: 'monthly',
    firstDate: '2026-01-05',
    nextDue: '2026-09-05',
  });
  ids.rent = rent.id;
  const tx = (type: 'expense' | 'income', amountCents: number, date: string, more = {}) =>
    repos.transactions.create({ type, amountCents, date, accountId: checking.id, ...more });
  await tx('income', 400000, '2026-06-30', { categoryId: CAT.salary });
  await tx('expense', 150000, '2026-07-01', { categoryId: CAT.housing, recurringId: rent.id });
  await tx('expense', 5000, '2026-07-05', { categoryId: CAT.utilities, recurringId: phone.id });
  await tx('expense', 30000, '2026-07-10', { categoryId: CAT.groceries });
  await tx('expense', 10000, '2026-07-12', { categoryId: CAT.diningOut });
  await tx('expense', 5000, '2026-07-20');
  await tx('income', 400000, '2026-07-31', { categoryId: CAT.salary });
  await repos.transactions.create({
    type: 'transfer',
    amountCents: 50000,
    date: '2026-07-31',
    accountId: checking.id,
    toAccountId: savings.id,
  });
  await tx('expense', 150000, '2026-08-01', { categoryId: CAT.housing, recurringId: rent.id });
}

async function open(route = '/money?tab=months') {
  return renderWithApp(
    async ({ repos }) => {
      await seed(repos);
      return (
        <main>
          <Routes>
            <Route path="/money/*" element={<MoneyRoutes />} />
          </Routes>
          <Where />
        </main>
      );
    },
    { route },
  );
}

const cells = (row: HTMLElement) =>
  within(row)
    .getAllByRole('cell')
    .map((c) => c.textContent);

describe('Months tab (MNY-11, MNY-12, MNY-18)', () => {
  it('lists months from the first transaction with recurring and other apart; transfers not counted', async () => {
    const { container } = await open();
    const table = await screen.findByRole('table', { name: 'Income and expenses by month' });
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(4));
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getByRole('rowheader').textContent)).toEqual([
      'Aug 2026',
      'Jul 2026',
      'Jun 2026',
    ]);
    await waitFor(() =>
      expect(cells(rows[1]!)).toEqual(['+$4,000.00', '−$2,000.00', '$1,550.00', '$450.00', '+$2,000.00']),
    );
    expect(cells(rows[0]!)).toEqual(['$0.00', '−$1,500.00', '$1,500.00', '$0.00', '−$1,500.00']);
    expect(within(rows[0]!).getByRole('button', { name: 'Aug 2026' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect((await axe.run(container)).violations).toEqual([]);
  });

  it('shows the selected month’s breakdown, in the URL, with links to its transactions', async () => {
    const { user } = await open();
    await user.click(await screen.findByRole('button', { name: 'Jul 2026' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/money?tab=months&month=2026-07');

    const split = await screen.findByRole('list', { name: 'Recurring and other' });
    await waitFor(() =>
      expect(
        within(split)
          .getAllByRole('listitem')
          .map((li) => li.textContent),
      ).toEqual(['Recurring$1,550.0078%', 'Rent$1,500.00', 'Phone$50.00', 'Other$450.0023%']),
    );
    const byCategory = screen.getByRole('list', { name: 'Expenses by category' });
    await waitFor(() =>
      expect(
        within(byCategory)
          .getAllByRole('listitem')
          .map((li) => li.textContent),
      ).toEqual([
        'Housing$1,500.0075%',
        'Groceries$300.0015%',
        'Dining out$100.005%',
        'Uncategorized$50.003%',
        'Utilities$50.003%',
      ]),
    );
    expect(
      within(screen.getByRole('list', { name: 'Income by category' })).getByRole('listitem'),
    ).toHaveTextContent('Salary$4,000.00100%');
    expect(screen.getByRole('region', { name: 'July 2026: expenses by category' })).toBeInTheDocument();

    await user.click(within(byCategory).getByRole('link', { name: 'Uncategorized' }));
    expect(screen.getByTestId('where')).toHaveTextContent(
      '/money?tab=transactions&month=2026-07&type=expense&category=none',
    );
    expect(await screen.findByRole('button', { name: /^Jul 20, Uncategorized/ })).toBeInTheDocument();
  });

  it('Recurring and Other link to the spending filter', async () => {
    const { user } = await open('/money?tab=months&month=2026-07');
    const split = await screen.findByRole('list', { name: 'Recurring and other' });
    await user.click(await within(split).findByRole('link', { name: 'Other' }));
    expect(screen.getByTestId('where')).toHaveTextContent(
      '/money?tab=transactions&month=2026-07&type=expense&spending=other',
    );
    await waitFor(() =>
      expect(
        screen
          .getAllByRole('button', { name: /^Jul / })
          .map((b) => b.getAttribute('aria-label')!.split(', ')[1]),
      ).toEqual(['Uncategorized', 'Dining out', 'Groceries']),
    );
  });
});

describe('Manage categories (MNY-10)', () => {
  it('adds, renames, archives, restores and deletes with the usage count', async () => {
    const { user, repos, container } = await open();
    await user.click(await screen.findByRole('button', { name: 'Manage categories' }));
    const dialog = screen.getByRole('dialog', { name: 'Spending categories' });
    const expenses = within(dialog).getByRole('list', { name: 'Expenses categories' });
    expect(within(expenses).getAllByRole('listitem')).toHaveLength(11);
    expect(
      within(within(dialog).getByRole('list', { name: 'Income categories' })).getAllByRole('listitem'),
    ).toHaveLength(2);
    expect((await axe.run(container)).violations).toEqual([]);

    await user.type(within(dialog).getByLabelText('New expense category name'), 'Coffee');
    await user.click(
      within(within(dialog).getByRole('form', { name: 'New expense category' })).getByRole('button', {
        name: 'Add',
      }),
    );
    await waitFor(() => expect(within(expenses).getAllByRole('listitem')).toHaveLength(12));

    await user.click(within(expenses).getByRole('button', { name: 'Rename Coffee' }));
    const input = within(expenses).getByLabelText('New name for Coffee');
    await user.clear(input);
    await user.type(input, 'Cafés{Enter}');
    expect(await within(expenses).findByText('Cafés')).toBeInTheDocument();

    await user.click(within(expenses).getByRole('button', { name: 'Archive Cafés' }));
    expect(await within(dialog).findByText('Archived (1)')).toBeInTheDocument();
    await user.click(within(dialog).getByText('Archived (1)'));
    await user.click(within(dialog).getByRole('button', { name: 'Restore Cafés' }));
    await waitFor(() => expect(within(dialog).queryByText('Archived (1)')).toBeNull());

    await user.click(within(expenses).getByRole('button', { name: 'Delete Dining out' }));
    const confirm = screen.getByRole('alertdialog', { name: 'Delete Dining out?' });
    expect(
      await within(confirm).findByText('1 transaction uses Dining out. It will become Uncategorized.'),
    ).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(within(expenses).queryByText('Dining out')).toBeNull());
    const { rows } = await repos.transactions.list({ categoryId: 'none' }, { limit: 10, offset: 0 });
    expect(rows.map((t) => t.amountCents)).toEqual([5000, 10000]);
  });

  it('says how many transactions a deleted category leaves uncategorized', () => {
    expect(deleteCategoryText('Dining out', 12)).toBe(
      '12 transactions use Dining out. They’ll become Uncategorized.',
    );
    expect(deleteCategoryText('Gifts', 0)).toBe('No transactions use Gifts.');
  });
});
