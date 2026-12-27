// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { Route, Routes } from 'react-router-dom';
import { archiveText } from './AccountPage';
import { MoneyRoutes } from './MoneyPage';
import { renderWithApp } from '../../../tests/render';
import type { setup } from '../../../tests/helpers';
import { GoalRoutes } from '@/features/goals/GoalPages';

// Net worth and savings goals (V1.3.2 phase 66; NET-1..3, DEBT-5, SAV-1..4, MNY-5).

type Repos = Awaited<ReturnType<typeof setup>>['repos'];

// Friday, August 14, 2026: the same logical day as the repositories' clock.
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 7, 14, 12, 0) }));
afterEach(() => vi.useRealTimers());

const ids: Record<string, string> = {};

async function open(seed: (repos: Repos) => Promise<void>, route = '/money') {
  return renderWithApp(
    async ({ repos }) => {
      await repos.settings.set('onboarding.completed', true);
      await seed(repos);
      return (
        <main>
          <Routes>
            <Route path="/money/*" element={<MoneyRoutes />} />
            <Route path="/goals/*" element={<GoalRoutes />} />
          </Routes>
        </main>
      );
    },
    { route },
  );
}

/**
 * Checking from January ($3,000, then −$100 in July), Savings from March ($5,000), a car loan
 * from June ($12,400 at 6.5%, $450 a month) and a Visa from July ($1,240.50, no APR or payment).
 */
async function seedAccounts(repos: Repos) {
  const add = async (
    key: string,
    name: string,
    kind: 'checking' | 'savings' | 'loan' | 'credit_card',
    cents: number,
    date: string,
    debt: { aprBps?: number; monthlyPaymentCents?: number } = {},
  ) => {
    ids[key] = (
      await repos.accounts.create({ name, kind, openingBalanceCents: cents, openingDate: date, ...debt })
    ).id;
  };
  await add('checking', 'Checking', 'checking', 300000, '2026-01-01');
  await add('savings', 'Savings', 'savings', 500000, '2026-03-01');
  await add('loan', 'Car loan', 'loan', -1240000, '2026-06-01', { aprBps: 650, monthlyPaymentCents: 45000 });
  await add('visa', 'Visa', 'credit_card', -124050, '2026-07-01');
  await repos.transactions.create({
    type: 'expense',
    amountCents: 10000,
    date: '2026-07-10',
    accountId: ids.checking!,
  });
}

const fund = (repos: Repos, over: object = {}) =>
  repos.goals.create({
    title: 'Emergency fund',
    progressMode: 'account',
    progressTarget: 10000,
    accountIds: [ids.savings!],
    startDate: '2026-03-01',
    targetDate: '2027-12-31',
    ...over,
  });

describe('Net worth tab (NET-1..3, DEBT-5)', () => {
  it('shows net worth, its changes, the month-end chart as a table, the groups and the debts', async () => {
    const { user, container } = await open(seedAccounts, '/money?tab=networth');
    expect(await screen.findByText('Net worth −$5,740.50')).toBeInTheDocument();
    expect(screen.getByText(/· assets \$7,900\.00 · owed \$13,640\.50/)).toBeInTheDocument();
    // This month vs July's end; 12 months vs the first month (the history is shorter).
    expect(screen.getByText('$0.00 this month · −$8,740.50 in 12 months')).toBeInTheDocument();

    const table = screen.getByRole('table', { name: 'Net worth at the end of each month' });
    expect(
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((r) => [...(r as HTMLTableRowElement).cells].slice(0, 2).map((c) => c.textContent)),
    ).toEqual([
      ['January 2026', '$3,000.00'],
      ['February 2026', '$3,000.00'],
      ['March 2026', '$8,000.00'],
      ['April 2026', '$8,000.00'],
      ['May 2026', '$8,000.00'],
      ['June 2026', '−$4,400.00'],
      ['July 2026', '−$5,740.50'],
      ['August 2026', '−$5,740.50'],
    ]);

    const assets = screen.getByRole('region', { name: 'Assets' });
    expect(
      within(assets)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Checking$2,900.00', 'Savings$5,000.00']);
    const debts = screen.getByRole('region', { name: 'Debts' });
    expect(
      within(debts)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Car loan$12,400.00 owed', 'Visa$1,240.50 owed']);

    // DEBT-5: largest first, with the estimate or what's missing; no Debt-free line while one is missing.
    const paying = screen.getByRole('region', { name: 'Paying off' });
    const rows = within(paying).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Car loan$12,400.006.5%$450.00Feb 2029');
    expect(rows[2]).toHaveTextContent('Visa$1,240.50——add the APR and a payment →');
    expect(rows[3]).toHaveTextContent('Total owed$13,640.50');
    expect(screen.queryByText(/Debt-free by/)).toBeNull();
    expect((await axe.run(container)).violations).toEqual([]);

    await user.click(screen.getByRole('radio', { name: 'All time' }));
    expect(screen.getByRole('radio', { name: 'All time' })).toBeChecked();
  });

  it('says when every debt is paid off, and opens on All time from the URL', async () => {
    await open(async (repos) => {
      await seedAccounts(repos);
      await repos.accounts.update(ids.visa!, { aprBps: 2399, monthlyPaymentCents: 20000 });
    }, '/money?tab=networth&range=all');
    expect(await screen.findByText('Debt-free by February 2029')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'All time' })).toBeChecked();
  });

  it('the Overview total is net worth, archived accounts included (NET-1)', async () => {
    await open(async (repos) => {
      await seedAccounts(repos);
      await repos.accounts.archive(ids.visa!);
    });
    await waitFor(() =>
      expect(screen.getByRole('row', { name: /Net worth/ })).toHaveTextContent('−$5,740.50'),
    );
  });
});

describe('Savings goals (SAV-1..4, MNY-5)', () => {
  it('can’t pick account balance without an asset account', async () => {
    await open(async (repos) => {
      await repos.accounts.create({ name: 'Visa', kind: 'credit_card', openingBalanceCents: 0 });
    }, '/goals/new');
    const mode = await screen.findByRole('radio', { name: /Account balance/ });
    expect(mode).toBeDisabled();
    expect(screen.getByText('Add an account in Money first.')).toBeInTheDocument();
  });

  it('creates an account balance goal; its page shows the amount and the accounts', async () => {
    const { user, repos, container } = await open(seedAccounts, '/goals/new');
    await user.type(await screen.findByLabelText('Title'), 'Emergency fund');
    await user.click(screen.getByRole('radio', { name: /Account balance/ }));
    // Only live asset accounts.
    const group = screen.getByRole('group', { name: 'Accounts it counts' });
    expect(
      within(group)
        .getAllByRole('checkbox')
        .map((c) => c.parentElement!.textContent),
    ).toEqual(['Checking', 'Savings']);
    await user.click(screen.getByRole('button', { name: 'Create goal' }));
    expect(screen.getByText('Enter a target amount greater than 0')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Target amount ($)'), '10000');
    await user.click(screen.getByRole('button', { name: 'Create goal' }));
    expect(screen.getByText('Pick at least one account')).toBeInTheDocument();
    await user.click(within(group).getByRole('checkbox', { name: 'Savings' }));
    expect((await axe.run(container)).violations).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Create goal' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Emergency fund' })).toBeInTheDocument();
    expect(await screen.findByText('$5,000.00 of $10,000.00')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Savings' })).toHaveAttribute(
      'href',
      `/money/accounts/${ids.savings}`,
    );
    expect((await repos.goals.list())[0]).toMatchObject({
      progressMode: 'account',
      accountIds: [ids.savings],
    });
  });

  it('lists active savings goals on the Overview (SAV-4)', async () => {
    await open(async (repos) => {
      await seedAccounts(repos);
      await fund(repos);
      await fund(repos, { title: 'Paused fund', status: 'paused' });
    });
    const section = await screen.findByRole('region', { name: 'Savings goals' });
    const items = within(section).getAllByRole('listitem');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent(/^Emergency fund\$5,000 of \$10,000/);
    expect(within(section).getByRole('link', { name: 'Emergency fund' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/goals\//),
    );
  });

  it('an account a goal counts lists it, can’t be deleted, and asks before archiving (MNY-5)', async () => {
    const { user, repos } = await open(async (repos) => {
      await seedAccounts(repos);
      await fund(repos);
    });
    await user.click(await screen.findByRole('link', { name: 'Savings' }));
    const goals = await screen.findByRole('region', { name: 'Goals counting this account' });
    expect(within(goals).getByRole('link', { name: 'Emergency fund' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Archive' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    expect(
      within(screen.getByRole('alertdialog')).getByText(
        'Emergency fund counts this account. Archive it anyway? The goal keeps counting its balance.',
      ),
    ).toBeInTheDocument();
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Archive' }));
    await screen.findByRole('button', { name: 'Restore' });
    expect((await repos.accounts.get(ids.savings!))!.archivedAt).toBeDefined();
  });

  it('a recorded transaction moves the goal (SAV-3)', async () => {
    const { user, repos } = await open(async (repos) => {
      await seedAccounts(repos);
      ids.goal = (await fund(repos)).id;
    });
    await screen.findByRole('region', { name: 'Savings goals' });
    await repos.transactions.create({
      type: 'transfer',
      amountCents: 50000,
      date: '2026-08-14',
      accountId: ids.checking!,
      toAccountId: ids.savings!,
    });
    // A write through the app reloads goals with Money.
    await user.click(screen.getByRole('button', { name: '+ Add transaction' }));
    await user.type(within(screen.getByRole('dialog')).getByLabelText('Amount'), '1');
    await user.selectOptions(within(screen.getByRole('dialog')).getByLabelText('Account'), 'Checking');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'Savings goals' })).toHaveTextContent('$5,500 of $10,000'),
    );
  });
});

describe('archive wording', () => {
  it('names every goal', () => {
    expect(archiveText(['A', 'B', 'C'])).toBe(
      'A, B and C count this account. Archive it anyway? The goals keep counting its balance.',
    );
  });
});
