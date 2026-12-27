// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { Route, Routes } from 'react-router-dom';
import { parseApr, payMoreText, payoffText } from './debtText';
import { MoneyRoutes } from './MoneyPage';
import { renderWithApp } from '../../../tests/render';
import type { setup } from '../../../tests/helpers';

// Recurring transfers and debts (V1.3.2 phase 65; MNY-20, MNY-21, DEBT-1..4).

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
          openingBalanceCents: 300000,
          openingDate: '2026-01-01',
        })
      ).id;
      ids.savings = (
        await repos.accounts.create({
          name: 'Savings',
          kind: 'savings',
          openingBalanceCents: 0,
          openingDate: '2026-01-01',
        })
      ).id;
      await seed?.(repos);
      return (
        <main>
          <Routes>
            <Route path="/money/*" element={<MoneyRoutes />} />
          </Routes>
        </main>
      );
    },
    { route },
  );
}

const dialog = () => screen.getByRole('dialog');

async function seedLoan(repos: Repos, over: { aprBps?: number; monthlyPaymentCents?: number } = {}) {
  ids.loan = (
    await repos.accounts.create({
      name: 'Car loan',
      kind: 'loan',
      openingBalanceCents: -1240000,
      openingDate: '2026-08-01',
      ...over,
    })
  ).id;
}

describe('debt words', () => {
  it('reads an APR as typed', () => {
    expect(parseApr('6.5')).toBe(650);
    expect(parseApr('23.99%')).toBe(2399);
    expect(parseApr('0')).toBe(0);
    expect(parseApr('.5')).toBe(50);
    expect(parseApr('100')).toBeNull();
    expect(parseApr('6.555')).toBeNull();
    expect(parseApr('-1')).toBeNull();
    expect(parseApr('abc')).toBeNull();
  });

  it('says every payoff outcome (DEBT-3, DEBT-4)', () => {
    expect(payoffText({ kind: 'paid', month: '2031-03', months: 55, interestCents: 341200 })).toBe(
      'Paid off by March 2031, about $3,412.00 in interest.',
    );
    expect(payoffText({ kind: 'never', minimumCents: 12000 })).toBe(
      'This payment doesn’t cover the interest. Pay more than $120.00 a month to pay it off.',
    );
    expect(payoffText({ kind: 'too_long' })).toBe('More than 50 years at this payment.');
    expect(payMoreText({ kind: 'paid', month: '2029-08', months: 36, interestCents: 0 }, 19, 110400)).toBe(
      'Paid off by August 2029, 19 months sooner, saving about $1,104.00 in interest.',
    );
    expect(payMoreText({ kind: 'paid', month: '2029-08', months: 36, interestCents: 0 }, 1, 100)).toContain(
      '1 month sooner',
    );
  });
});

describe('recurring transfers (MNY-20, MNY-21)', () => {
  it('adds a transfer with From and To and no category; lists it in Transfers with its monthly line', async () => {
    const { user, repos, container } = await open(undefined, '/money?tab=recurring');
    await user.click(await screen.findByRole('button', { name: '+ Add recurring item' }));
    await user.click(within(dialog()).getByRole('radio', { name: 'Transfer' }));
    expect(within(dialog()).queryByLabelText('Category')).toBeNull();
    await user.type(within(dialog()).getByLabelText('Name'), 'Savings');
    await user.type(within(dialog()).getByLabelText('Usual amount'), '500');
    await user.selectOptions(within(dialog()).getByLabelText('From'), 'Checking');
    // The same account twice is refused.
    await user.selectOptions(within(dialog()).getByLabelText('To'), 'Checking');
    await user.click(within(dialog()).getByRole('button', { name: 'Add item' }));
    expect(within(dialog()).getByText('Pick two different accounts.')).toBeInTheDocument();
    await user.selectOptions(within(dialog()).getByLabelText('To'), 'Savings');
    expect((await axe.run(container)).violations).toEqual([]);
    await user.click(within(dialog()).getByRole('button', { name: 'Add item' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const table = await screen.findByRole('region', { name: 'Transfers' });
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent(
      'Savings$500.00Monthly on the 14thChecking → Savings—',
    );
    expect(screen.getByText('Recurring transfers: about $500 a month')).toBeInTheDocument();
    expect(screen.queryByText(/Recurring expenses/)).toBeNull();
    expect((await repos.recurringItems.list())[0]).toMatchObject({
      type: 'transfer',
      accountId: ids.checking,
      toAccountId: ids.savings,
    });
    expect((await repos.recurringItems.list())[0]!.categoryId).toBeUndefined();
  });

  it('shows a due transfer with its accounts and records it as a linked transfer', async () => {
    const { user, repos } = await open(async (repos) => {
      ids.item = (
        await repos.recurringItems.create({
          name: 'Savings',
          type: 'transfer',
          amountCents: 50000,
          accountId: ids.checking!,
          toAccountId: ids.savings!,
          frequency: 'monthly',
          firstDate: '2026-01-14',
          nextDue: '2026-08-14',
        })
      ).id;
    });
    const due = await screen.findByRole('list', { name: 'Due now' });
    expect(due.querySelector('.grow')).toHaveTextContent(
      'Savings · $500.00 · Checking → Savings · due Aug 14',
    );
    await user.click(within(due).getByRole('button', { name: 'Record Savings, due Aug 14' }));
    expect(within(dialog()).getByRole('radio', { name: 'Transfer' })).toBeChecked();
    expect(within(dialog()).getByLabelText('From')).toHaveDisplayValue('Checking');
    expect(within(dialog()).getByLabelText('To')).toHaveDisplayValue('Savings');
    await user.click(within(dialog()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const { rows } = await repos.transactions.list({}, { limit: 10, offset: 0 });
    expect(rows.map((t) => [t.type, t.toAccountId, t.recurringId])).toEqual([
      ['transfer', ids.savings, ids.item],
    ]);
    expect((await repos.recurringItems.get(ids.item!))!.nextDue).toBe('2026-09-14');
    // Not spending or income (MNY-21).
    expect(await repos.transactions.monthTotals('2026-08', '2026-08')).toEqual([]);
  });
});

describe('debt accounts (DEBT-1, DEBT-2)', () => {
  it('adds a loan with the amount owed, an APR and a payment, and shows it as owed', async () => {
    const { user, repos, container } = await open();
    await user.click(await screen.findByRole('button', { name: '+ Add account' }));
    await user.type(within(dialog()).getByLabelText('Name'), 'Car loan');
    expect(within(dialog()).queryByLabelText(/^APR/)).toBeNull();
    await user.selectOptions(within(dialog()).getByLabelText('Kind'), 'Loan');
    await user.type(within(dialog()).getByLabelText('Amount owed'), '12,400');
    await user.type(within(dialog()).getByLabelText(/^APR/), '120');
    await user.click(within(dialog()).getByRole('button', { name: 'Add account' }));
    expect(within(dialog()).getByText('Enter an APR from 0 to 99.99, like 6.5.')).toBeInTheDocument();
    await user.clear(within(dialog()).getByLabelText(/^APR/));
    await user.type(within(dialog()).getByLabelText(/^APR/), '6.5');
    await user.type(within(dialog()).getByLabelText(/^Monthly payment/), '450');
    expect((await axe.run(container)).violations).toEqual([]);
    await user.click(within(dialog()).getByRole('button', { name: 'Add account' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const loan = (await repos.accounts.list()).find((a) => a.name === 'Car loan')!;
    expect(loan).toMatchObject({
      kind: 'loan',
      openingBalanceCents: -1240000,
      aprBps: 650,
      monthlyPaymentCents: 45000,
    });
    expect(await screen.findByText('$12,400.00 owed')).toBeInTheDocument();
  });

  it('editing to an asset kind drops the APR and payment', async () => {
    const { user, repos } = await open((r) => seedLoan(r, { aprBps: 650, monthlyPaymentCents: 45000 }));
    await user.click(await screen.findByRole('link', { name: 'Car loan' }));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(within(dialog()).getByLabelText(/^APR/)).toHaveValue('6.5');
    expect(within(dialog()).getByLabelText(/^Monthly payment/)).toHaveValue('450.00');
    await user.clear(within(dialog()).getByLabelText(/^Monthly payment/));
    await user.click(within(dialog()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const loan = (await repos.accounts.get(ids.loan!))!;
    expect(loan.aprBps).toBe(650);
    expect(loan.monthlyPaymentCents).toBeUndefined();
  });
});

describe('Payoff (DEBT-2..4)', () => {
  const openLoan = async (seed: (r: Repos) => Promise<void>) => {
    const app = await open(seed);
    await app.user.click(await screen.findByRole('link', { name: 'Car loan' }));
    await screen.findByRole('heading', { level: 1, name: 'Car loan' });
    return app;
  };
  const section = () => screen.getByRole('region', { name: 'Payoff' });

  it('shows the estimate, and Pay more updates it in a live region', async () => {
    const { user, container } = await openLoan((r) =>
      seedLoan(r, { aprBps: 650, monthlyPaymentCents: 45000 }),
    );
    expect(
      await within(await screen.findByRole('region', { name: 'Payoff' })).findByText(
        'Owed $12,400.00 · APR 6.5% · $450.00 a month',
      ),
    ).toBeInTheDocument();
    // From August 2026: 30 payments, the last one partial.
    expect(
      within(section()).getByText('Paid off by February 2029, about $1,065.63 in interest.'),
    ).toBeInTheDocument();
    await user.type(within(section()).getByLabelText('Pay more each month'), '100');
    const live = section().querySelector('[aria-live="polite"]')!;
    await waitFor(() =>
      expect(live).toHaveTextContent(
        'Paid off by September 2028, 5 months sooner, saving about $204.63 in interest.',
      ),
    );
    await user.clear(within(section()).getByLabelText('Pay more each month'));
    await user.type(within(section()).getByLabelText('Pay more each month'), 'abc');
    await waitFor(() => expect(live).toHaveTextContent('Enter an amount, like 100.'));
    expect((await axe.run(container)).violations).toEqual([]);
  });

  it('uses the recurring transfers into it when it has no payment', async () => {
    await openLoan(async (r) => {
      await seedLoan(r, { aprBps: 650 });
      await r.recurringItems.create({
        name: 'Loan payment',
        type: 'transfer',
        amountCents: 45000,
        accountId: ids.checking!,
        toAccountId: ids.loan!,
        frequency: 'monthly',
        firstDate: '2026-08-20',
      });
    });
    expect(
      await within(await screen.findByRole('region', { name: 'Payoff' })).findByText(
        'Owed $12,400.00 · APR 6.5% · $450.00 a month (using your recurring transfer)',
      ),
    ).toBeInTheDocument();
    expect(within(section()).getByText(/^Paid off by February 2029/)).toBeInTheDocument();
  });

  it('says when the payment doesn’t cover the interest', async () => {
    await openLoan((r) => seedLoan(r, { aprBps: 2400, monthlyPaymentCents: 20000 }));
    // $12,400 at 24%: $248.00 of interest a month.
    expect(
      await within(await screen.findByRole('region', { name: 'Payoff' })).findByText(
        'This payment doesn’t cover the interest. Pay more than $248.00 a month to pay it off.',
      ),
    ).toBeInTheDocument();
  });

  it('says what’s missing, with a way to edit the account', async () => {
    const { user } = await openLoan((r) => seedLoan(r, { aprBps: 650 }));
    const payoff = await screen.findByRole('region', { name: 'Payoff' });
    expect(within(payoff).getByText(/Add a monthly payment to see when it’s paid off\./)).toBeInTheDocument();
    expect(within(payoff).queryByLabelText('Pay more each month')).toBeNull();
    await user.click(within(payoff).getByRole('button', { name: 'Edit account' }));
    expect(within(dialog()).getByLabelText(/^Monthly payment/)).toBeInTheDocument();
  });

  it('has no Payoff when nothing is owed, or for an asset', async () => {
    await openLoan((r) =>
      r.accounts.create({ name: 'Car loan', kind: 'loan', openingBalanceCents: 0 }).then(() => {}),
    );
    expect(screen.queryByRole('region', { name: 'Payoff' })).toBeNull();
  });
});
