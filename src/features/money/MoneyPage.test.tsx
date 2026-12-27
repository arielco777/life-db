// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { Route, Routes, useLocation } from 'react-router-dom';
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

async function open(seed?: (repos: Repos) => Promise<void>, route = '/money') {
  return renderWithApp(
    async ({ repos }) => {
      await seed?.(repos);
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

const ids: Record<string, string> = {};

/** Checking ($1,000 from Jan 1), Visa ($200 owed), a few July and August transactions. */
async function seed(repos: Repos) {
  const checking = await repos.accounts.create({
    name: 'Checking',
    kind: 'checking',
    openingBalanceCents: 100000,
    openingDate: '2026-01-01',
  });
  const visa = await repos.accounts.create({
    name: 'Visa',
    kind: 'credit_card',
    openingBalanceCents: -20000,
    openingDate: '2026-01-01',
  });
  ids.checking = checking.id;
  ids.visa = visa.id;
  const rent = await repos.recurringItems.create({
    name: 'Rent',
    type: 'expense',
    amountCents: 50000,
    accountId: checking.id,
    categoryId: CAT.housing,
    frequency: 'monthly',
    firstDate: '2026-01-01',
    nextDue: '2026-08-01',
  });
  await repos.recurringItems.record(rent.id, '2026-08-01', {
    type: 'expense',
    amountCents: 50000,
    date: '2026-08-01',
    accountId: checking.id,
    categoryId: CAT.housing,
    description: 'Rent',
  });
  await repos.transactions.create({
    type: 'income',
    amountCents: 240000,
    date: '2026-07-31',
    accountId: checking.id,
    categoryId: CAT.salary,
    description: 'Acme payroll',
  });
  await repos.transactions.create({
    type: 'expense',
    amountCents: 5420,
    date: '2026-08-10',
    accountId: visa.id,
    categoryId: CAT.groceries,
    description: 'Trader Joe’s',
    note: 'Weekly shop',
  });
  await repos.transactions.create({
    type: 'transfer',
    amountCents: 10000,
    date: '2026-08-12',
    accountId: checking.id,
    toAccountId: visa.id,
  });
}

const dialog = () => screen.getByRole('dialog');
const accountsTable = () => screen.getByRole('table');
const rowOf = (name: string) => within(accountsTable()).getByRole('link', { name }).closest('tr')!;

describe('Money page (Phase 56)', () => {
  it('starts with the empty state; adding an account shows the Overview (MNY-1, MNY-3)', async () => {
    const { user, container } = await open();
    expect(
      await screen.findByText(
        'Add an account to start tracking money: cash, a bank account or a credit card.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Add transaction' })).toBeNull();
    expect((await axe.run(container)).violations).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Add account' }));
    expect(within(dialog()).getByLabelText('Name')).toHaveFocus();
    await user.click(within(dialog()).getByRole('button', { name: 'Add account' }));
    expect(within(dialog()).getByText('Give the account a name.')).toBeInTheDocument();
    await user.type(within(dialog()).getByLabelText('Name'), 'Wallet');
    await user.selectOptions(within(dialog()).getByLabelText('Kind'), 'Cash');
    await user.type(within(dialog()).getByLabelText('Starting balance'), '62');
    await user.click(within(dialog()).getByRole('button', { name: 'Add account' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(rowOf('Wallet')).getByText('Cash')).toBeInTheDocument();
    expect(within(rowOf('Wallet')).getByText('$62.00')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: '+ Add transaction' })).toBeInTheDocument();
  });

  it('shows balances, what a card owes, the total, the month and the latest transactions (MNY-4, MNY-18)', async () => {
    const { container } = await open(seed);
    await screen.findByRole('table');
    await screen.findByText('$2,800.00');
    // Checking: 1,000 + 2,400 − 500 − 100 = 2,800. Visa: owed 200 + 54.20 − 100 = 154.20.
    expect(within(rowOf('Checking')).getByText('$2,800.00')).toBeInTheDocument();
    expect(within(rowOf('Visa')).getByText('$154.20 owed')).toBeInTheDocument();
    expect(within(accountsTable()).getByRole('row', { name: /Net worth/ })).toHaveTextContent('$2,645.80');

    const month = screen.getByRole('region', { name: 'August 2026' });
    expect(month).toHaveTextContent('Income$0.00');
    expect(month).toHaveTextContent('Expenses−$554.20 (recurring $500.00 · other $54.20)');
    expect(month).toHaveTextContent('Net−$554.20');

    const latest = screen.getByRole('list', { name: 'Latest transactions' });
    await within(latest).findByText('Groceries');
    expect(
      within(latest)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual([
      'Aug 12, Transfer, Checking → Visa, $100.00',
      'Aug 10, Trader Joe’s, Groceries, Visa, −$54.20',
      'Aug 1, Rent, Recurring, Housing, Checking, −$500.00',
      'Jul 31, Acme payroll, Salary, Checking, +$2,400.00',
    ]);
    expect((await axe.run(container)).violations).toEqual([]);
  });

  it('adds expenses with Save and add another, remembering type and account (MNY-7)', async () => {
    const { user, repos } = await open(seed);
    await user.click(await screen.findByRole('button', { name: '+ Add transaction' }));
    expect(within(dialog()).getByLabelText('Amount')).toHaveFocus();
    await user.click(within(dialog()).getByRole('radio', { name: 'Income' }));
    await user.type(within(dialog()).getByLabelText('Amount'), '12.5');
    await user.selectOptions(within(dialog()).getByLabelText('Account'), 'Checking');
    await user.selectOptions(within(dialog()).getByLabelText('Category'), 'Other income');
    await user.type(within(dialog()).getByLabelText(/^Description/), 'Refund');
    await user.click(within(dialog()).getByRole('button', { name: 'Save and add another' }));

    expect(await within(dialog()).findByRole('status')).toHaveTextContent('Saved.');
    expect(within(dialog()).getByLabelText('Amount')).toHaveValue('');
    expect(within(dialog()).getByLabelText(/^Description/)).toHaveValue('');
    expect(within(dialog()).getByLabelText('Category')).toHaveDisplayValue('Other income');
    await user.type(within(dialog()).getByLabelText('Amount'), '$1,000{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const { rows } = await repos.transactions.list({ type: 'income' }, { limit: 10, offset: 0 });
    expect(rows.map((t) => [t.amountCents, t.description ?? null, t.date])).toEqual([
      [100000, null, '2026-08-14'],
      [1250, 'Refund', '2026-08-14'],
      [240000, 'Acme payroll', '2026-07-31'],
    ]);
    await waitFor(() => expect(within(rowOf('Checking')).getByText('$3,812.50')).toBeInTheDocument());

    // The next Add transaction starts with the last type and account.
    await user.click(screen.getByRole('button', { name: '+ Add transaction' }));
    expect(within(dialog()).getByRole('radio', { name: 'Income' })).toBeChecked();
    expect(within(dialog()).getByLabelText('Account')).toHaveDisplayValue('Checking');
  });

  it('checks amounts and transfers before saving (MNY-6)', async () => {
    const { user, container } = await open(seed);
    await user.click(await screen.findByRole('button', { name: '+ Add transaction' }));
    await user.click(within(dialog()).getByRole('radio', { name: 'Transfer' }));
    expect(within(dialog()).queryByLabelText('Category')).toBeNull();
    expect(within(dialog()).queryByLabelText(/^Recurring item/)).toBeNull();
    await user.type(within(dialog()).getByLabelText('Amount'), '12.345');
    await user.selectOptions(within(dialog()).getByLabelText('From'), 'Visa');
    await user.selectOptions(within(dialog()).getByLabelText('To'), 'Visa');
    await user.click(within(dialog()).getByRole('button', { name: 'Save' }));
    expect(
      within(dialog()).getByText('Enter an amount between $0.01 and $999,999,999.99.'),
    ).toBeInTheDocument();
    expect(within(dialog()).getByText('Pick two different accounts.')).toBeInTheDocument();
    await waitFor(() => expect(within(dialog()).getByLabelText('Amount')).toHaveFocus());
    expect(within(dialog()).getByLabelText('Date')).toHaveAttribute('max', '2026-08-14');
    expect((await axe.run(container)).violations).toEqual([]);

    await user.clear(within(dialog()).getByLabelText('Amount'));
    await user.type(within(dialog()).getByLabelText('Amount'), '54.20');
    await user.selectOptions(within(dialog()).getByLabelText('From'), 'Checking');
    await user.click(within(dialog()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(rowOf('Visa')).getByText('$100.00 owed')).toBeInTheDocument();
  });

  it('edits and deletes a transaction; linking to a recurring item by hand (MNY-8, MNY-19)', async () => {
    const { user, repos } = await open(seed);
    const latest = await screen.findByRole('list', { name: 'Latest transactions' });
    await user.click(within(latest).getByRole('button', { name: /Trader Joe’s/ }));
    expect(screen.getByRole('heading', { name: 'Edit transaction' })).toBeInTheDocument();
    expect(within(dialog()).getByLabelText('Amount')).toHaveValue('54.20');
    expect(within(dialog()).queryByRole('button', { name: 'Save and add another' })).toBeNull();
    await user.clear(within(dialog()).getByLabelText('Amount'));
    await user.type(within(dialog()).getByLabelText('Amount'), '60');
    await user.selectOptions(within(dialog()).getByLabelText(/^Recurring item/), 'Rent');
    await user.click(within(dialog()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      within(latest).getByRole('button', { name: /Trader Joe’s, Recurring, Groceries, Visa, −\$60\.00/ }),
    );
    expect(screen.getByRole('region', { name: 'August 2026' })).toHaveTextContent(
      '(recurring $560.00 · other $0.00)',
    );
    // Linking by hand never moves the item's due date.
    expect((await repos.recurringItems.list())[0]!.nextDue).toBe('2026-09-01');

    await user.click(within(latest).getByRole('button', { name: /Trader Joe’s/ }));
    await user.click(within(dialog()).getByRole('button', { name: 'Delete' }));
    const confirm = screen.getByRole('alertdialog', { name: 'Delete this transaction?' });
    expect(confirm).toHaveTextContent('This can’t be undone.');
    await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(latest).queryByRole('button', { name: /Trader Joe’s/ })).toBeNull();
    expect(within(rowOf('Visa')).getByText('$100.00 owed')).toBeInTheDocument();
  });
});

describe('Transactions tab (MNY-9)', () => {
  it('lists by month with filters in the URL', async () => {
    const { user, container } = await open(seed);
    await user.click(await screen.findByRole('tab', { name: 'Transactions' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/money?tab=transactions');
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'August 2026',
      'July 2026',
    ]);
    expect((await axe.run(container)).violations).toEqual([]);

    await user.selectOptions(screen.getByLabelText('Spending'), 'Recurring');
    expect(screen.getByTestId('where')).toHaveTextContent('/money?tab=transactions&spending=recurring');
    const rows = () =>
      screen
        .queryAllByRole('button', { name: /^(Aug|Jul) / })
        .map((b) => b.getAttribute('aria-label')!.split(',')[1]);
    await waitFor(() => expect(rows()).toEqual([' Rent']));

    await user.selectOptions(screen.getByLabelText('Spending'), 'Other');
    await waitFor(() => expect(rows()).toEqual([' Trader Joe’s', ' Acme payroll']));

    await user.selectOptions(screen.getByLabelText('Spending'), 'All');
    await user.selectOptions(screen.getByLabelText('Account'), 'Visa');
    await waitFor(() => expect(rows()).toEqual([' Transfer', ' Trader Joe’s']));

    await user.type(screen.getByLabelText('Search'), 'weekly');
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('q=weekly'));
    await waitFor(() => expect(rows()).toEqual([' Trader Joe’s']));

    await user.selectOptions(screen.getByLabelText('Month'), 'July 2026');
    expect(await screen.findByText('Nothing matches these filters.')).toBeInTheDocument();

    // Leaving the tab drops its filters.
    await user.click(screen.getByRole('tab', { name: 'Overview' }));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/money$/);
  });

  it('opens with filters from a link, and shows 100 at a time', async () => {
    const { user } = await open(async (repos) => {
      await seed(repos);
      for (let i = 0; i < 105; i++)
        await repos.transactions.create({
          type: 'expense',
          amountCents: 100 + i,
          date: '2026-06-15',
          accountId: ids.checking!,
          categoryId: CAT.diningOut,
        });
    }, `/money?tab=transactions&category=${CAT.diningOut}`);
    expect(await screen.findByText('Showing 100 of 105')).toBeInTheDocument();
    expect(screen.getByLabelText('Category')).toHaveDisplayValue('Dining out');
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull());
    expect(screen.getAllByRole('button', { name: /^Jun 15, Dining out/ })).toHaveLength(105);
  });
});

describe('Account page (MNY-5)', () => {
  it('shows the running balance; Delete waits until nothing uses the account', async () => {
    const { user, container } = await open(seed);
    await user.click(await screen.findByRole('link', { name: 'Checking' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Checking' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '← Money' })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Checking transactions' });
    expect(
      within(list)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')!.split(', ').at(-1)),
    ).toEqual(['balance $2,800.00', 'balance $2,900.00', 'balance $3,400.00']);
    const del = screen.getByRole('button', { name: 'Delete' });
    await waitFor(() => expect(del).toBeDisabled());
    expect(del).toHaveAccessibleDescription(
      'Accounts in use by transactions, recurring items or goals can be archived instead.',
    );
    expect((await axe.run(container)).violations).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Archive' }));
    await screen.findByRole('button', { name: 'Restore' });
    await user.click(screen.getByRole('link', { name: '← Money' }));
    await screen.findByRole('table');
    expect(screen.getByText('Archived (1)')).toBeInTheDocument();
    expect(within(accountsTable()).queryByRole('link', { name: 'Checking' })).toBeNull();
  });

  it('deletes an empty account after asking', async () => {
    const { user } = await open(async (repos) => {
      await repos.accounts.create({ name: 'Spare', kind: 'savings', openingBalanceCents: 0 });
    });
    await user.click(await screen.findByRole('link', { name: 'Spare' }));
    const del = await screen.findByRole('button', { name: 'Delete' });
    await waitFor(() => expect(del).toBeEnabled());
    await user.click(del);
    await user.click(
      within(screen.getByRole('alertdialog', { name: 'Delete this account?' })).getByRole('button', {
        name: 'Delete',
      }),
    );
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/money$/));
    expect(await screen.findByText(/Add an account to start tracking money/)).toBeInTheDocument();
  });
});
