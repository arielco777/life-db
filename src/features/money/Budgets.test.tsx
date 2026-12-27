// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { Route, Routes } from 'react-router-dom';
import { removeText } from './BudgetDialog';
import { overBudgetText } from './budgetText';
import { NO_BUDGETS } from './BudgetsTab';
import { deleteCategoryText } from './ManageCategories';
import { MoneyRoutes } from './MoneyPage';
import { renderWithApp } from '../../../tests/render';
import type { setup } from '../../../tests/helpers';
import { MenuBadge, MoneyBadge } from '@/app/Navigation';
import { DEFAULT_MONEY_CATEGORY_IDS as CAT } from '@/domain/ids';

// Budgets (V1.3.1, task 61.6; BUD-2, BUD-7..12, NAV-7, NFR-44).

type Repos = Awaited<ReturnType<typeof setup>>['repos'];

// Friday, August 14, 2026: the same logical day as the repositories' clock.
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 7, 14, 12, 0) }));
afterEach(() => vi.useRealTimers());

const ids: Record<string, string> = {};

async function open(seed?: (repos: Repos) => Promise<void>, route = '/money?tab=budgets') {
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

const spend = (repos: Repos, amountCents: number, date: string, categoryId?: string) =>
  repos.transactions.create({ type: 'expense', amountCents, date, accountId: ids.checking!, categoryId });

/** Groceries $600 (near: $512.40), Dining out $250 (over: $262.40), total $2,500; Transport and uncategorized spending. */
async function seedBudgets(repos: Repos) {
  await repos.budgets.set(null, '2026-08', 250000, false);
  await repos.budgets.set(CAT.groceries, '2026-08', 60000, false);
  await repos.budgets.set(CAT.diningOut, '2026-08', 25000, false);
  await spend(repos, 51240, '2026-08-03', CAT.groceries);
  await spend(repos, 26240, '2026-08-05', CAT.diningOut);
  await spend(repos, 14000, '2026-08-06', CAT.transport);
  await spend(repos, 4400, '2026-08-07');
  await repos.transactions.create({
    type: 'income',
    amountCents: 480000,
    date: '2026-08-01',
    accountId: ids.checking!,
  });
}

const dialog = () => screen.getByRole('dialog');
const rows = () => screen.getByRole('list', { name: /^Budgets for/ });

describe('budget texts', () => {
  it('names every budget that went over in one toast (BUD-11)', () => {
    expect(
      overBudgetText([
        { name: 'Dining out', month: '2026-12', overBy: 1240 },
        { name: null, month: '2026-12', overBy: 3000 },
      ]),
    ).toBe(
      'Dining out is over budget for December by $12.40. Your total budget is over for December by $30.00.',
    );
  });

  it('asks before removing, and says what deleting a category does to its budget (MNY-10)', () => {
    expect(removeText('Dining out', '2026-12')).toBe(
      'Remove the Dining out budget from December 2026 on? Earlier months keep it.',
    );
    expect(deleteCategoryText('Dining out', 12, true)).toBe(
      '12 transactions use Dining out. They’ll become Uncategorized, and its budget is removed.',
    );
    expect(deleteCategoryText('Dining out', 0, true)).toBe(
      'No transactions use Dining out. Its budget is removed.',
    );
    expect(deleteCategoryText('Dining out', 1)).toBe(
      '1 transaction uses Dining out. It will become Uncategorized.',
    );
  });
});

describe('Budgets tab (BUD-8)', () => {
  it('shows the empty state and the committed line; sets a category budget for this month', async () => {
    const { user, container } = await open();
    expect(await screen.findByText(NO_BUDGETS)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'August 2026' })).toBeInTheDocument();
    expect(screen.getByText(/^Income \$0\.00 · recurring \$0\.00 · left/)).toBeInTheDocument();
    expect((await axe.run(container)).violations).toEqual([]);

    await user.click(screen.getByRole('button', { name: '+ Set budget' }));
    await waitFor(() => expect(within(dialog()).getByLabelText('For')).toHaveFocus());
    expect((await axe.run(container)).violations).toEqual([]);
    await user.selectOptions(within(dialog()).getByLabelText('For'), 'Dining out');
    await user.type(within(dialog()).getByLabelText(/^Amount/), '250');
    await user.click(within(dialog()).getByRole('button', { name: 'Save' }));

    const row = await screen.findByRole('button', { name: /^Dining out: \$0\.00 of \$250\.00/ });
    expect(row).toHaveAccessibleName('Dining out: $0.00 of $250.00, $250.00 left, On track. Change budget');
    expect(screen.getByRole('link', { name: 'Dining out' })).toHaveAttribute(
      'href',
      `/money?tab=transactions&month=2026-08&category=${CAT.diningOut}&spending=other`,
    );
  });

  it('lists the total and category budgets with statuses in words, the hint, and Not budgeted', async () => {
    const { container } = await open(async (repos) => {
      await seedBudgets(repos);
      await repos.budgets.set(CAT.shopping, '2026-08', 200000, false); // categories add up to $2,850
    });
    const list = await screen.findByRole('list', { name: 'Budgets for August 2026' });
    const names = within(list)
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual([
      'Total budget: $958.80 of $2,500.00, $1,541.20 left, On track. Change budget',
      'Groceries: $512.40 of $600.00, $87.60 left, Near limit. Change budget',
      'Dining out: $262.40 of $250.00, over by $12.40, Over. Change budget',
      'Shopping: $0.00 of $2,000.00, $2,000.00 left, On track. Change budget',
    ]);
    expect(
      screen.getByText(
        'Your category budgets add up to $2,850.00, more than your total budget of $2,500.00.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/^Income \$4,800\.00 · recurring \$0\.00 · left after recurring \$4,800\.00/),
    ).toBeInTheDocument();

    const none = screen.getByRole('list', { name: 'Not budgeted' });
    expect(
      within(none)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Transport$140.00Set budget', 'Uncategorized$44.00']);
    expect(within(none).getByRole('button', { name: 'Set budget for Transport' })).toBeInTheDocument();
    expect((await axe.run(container)).violations).toEqual([]);
  });

  it('a budget set from next month shows from next month on', async () => {
    const { user } = await open(async (repos) => {
      await repos.budgets.set(CAT.groceries, '2026-07', 60000, false);
    });
    await user.click(await screen.findByRole('button', { name: '+ Set budget' }));
    await user.selectOptions(within(dialog()).getByLabelText('For'), 'Travel');
    await user.type(within(dialog()).getByLabelText(/^Amount/), '100');
    await user.click(within(dialog()).getByRole('radio', { name: 'Next month' }));
    expect(within(dialog()).getByText('Applies from September 2026 on.')).toBeInTheDocument();
    await user.click(within(dialog()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(rows()).queryByRole('button', { name: /^Travel/ })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Next month' }));
    expect(await screen.findByRole('heading', { name: 'September 2026' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /^Travel: \$0\.00 of \$100\.00/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
  });

  it('shows the carry-over, and past months open read-only', async () => {
    const { user } = await open(async (repos) => {
      await repos.budgets.set(CAT.shopping, '2026-07', 30000, true);
      await spend(repos, 20000, '2026-07-10', CAT.shopping);
      await spend(repos, 8000, '2026-08-10', CAT.shopping);
    });
    const row = await screen.findByRole('button', { name: /^Shopping/ });
    expect(row).toHaveAccessibleName(
      'Shopping: $80.00 of $400.00, $320.00 left, On track, including $100.00 carried over. Change budget',
    );
    expect(within(row).getByText('(including $100.00 carried over)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(await screen.findByRole('heading', { name: 'July 2026' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '+ Set budget' })).toBeNull();
    await user.click(await screen.findByRole('button', { name: /^Shopping: \$200\.00 of \$300\.00/ }));
    expect(
      within(dialog()).getByText('Past months keep the budgets they had. Change budgets from this month on.'),
    ).toBeInTheDocument();
    await user.click(within(dialog()).getByRole('button', { name: 'Go to August 2026' }));
    expect(await screen.findByRole('heading', { name: 'August 2026' })).toBeInTheDocument();
  });

  it('changes and removes a budget from this month on', async () => {
    const { user, repos } = await open(async (r) => {
      await r.budgets.set(CAT.groceries, '2026-07', 60000, false);
    });
    await user.click(await screen.findByRole('button', { name: /^Groceries/ }));
    const amount = within(dialog()).getByLabelText(/^Amount/);
    await waitFor(() => expect(amount).toHaveFocus());
    expect(amount).toHaveValue('600.00');
    await user.clear(amount);
    await user.type(amount, '650');
    await user.click(within(dialog()).getByRole('checkbox', { name: /^Carry over/ }));
    await user.click(within(dialog()).getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByRole('button', { name: /^Groceries: \$0\.00 of \$650\.00/ }),
    ).toBeInTheDocument();
    expect((await repos.budgets.months()).map((m) => [m.fromMonth, m.amountCents, m.carryOver])).toEqual([
      ['2026-07', 60000, false],
      ['2026-08', 65000, true],
    ]);

    await user.click(screen.getByRole('button', { name: /^Groceries/ }));
    await user.click(within(dialog()).getByRole('button', { name: 'Remove budget' }));
    const confirm = screen.getByRole('alertdialog');
    expect(confirm).toHaveTextContent(removeText('Groceries', '2026-08'));
    await user.click(within(confirm).getByRole('button', { name: 'Remove budget' }));
    expect(await screen.findByText('No budgets in August 2026.')).toBeInTheDocument();
  });
});

describe('Overview, toast and badges (BUD-9, BUD-11, BUD-12)', () => {
  it('shows the total and the budgets near or over, worst first', async () => {
    const { user } = await open(seedBudgets, '/money');
    const section = await screen.findByRole('list', { name: 'Budgets · August' });
    await waitFor(() =>
      expect(
        within(section)
          .getAllByRole('listitem')
          .map((li) => li.textContent),
      ).toEqual([
        'Total budget$1,541.20 left of $2,500.00● On track',
        'Dining outover by $12.40✕ Over',
        'Groceries$87.60 left of $600.00▲ Near limit',
      ]),
    );
    await user.click(screen.getByRole('button', { name: 'See all budgets →' }));
    expect(await screen.findByRole('list', { name: 'Budgets for August 2026' })).toBeInTheDocument();
  });

  it('says all other budgets are on track, and hides the section with no budgets', async () => {
    await open(async (repos) => {
      await repos.budgets.set(CAT.travel, '2026-08', 10000, false);
    }, '/money');
    expect(await screen.findByText('All other budgets on track')).toBeInTheDocument();
  });

  it('has no Budgets section without budgets', async () => {
    await open(undefined, '/money');
    await screen.findByRole('heading', { name: 'Accounts' });
    expect(screen.queryByRole('heading', { name: /^Budgets/ })).toBeNull();
  });

  it('toasts when a saved expense pushes budgets over, once; the badges count budgets over', async () => {
    const { user } = await open(async (repos) => {
      await repos.budgets.set(CAT.groceries, '2026-08', 10000, false);
      await repos.budgets.set(null, '2026-08', 10500, false);
      await spend(repos, 9000, '2026-08-02', CAT.groceries);
    }, '/money');
    await screen.findByRole('list', { name: 'Budgets · August' });
    expect(screen.getByTestId('money-badge')).toHaveTextContent(/^Money$/);

    const add = async (amount: string) => {
      await user.click(screen.getByRole('button', { name: '+ Add transaction' }));
      await user.type(within(dialog()).getByLabelText('Amount'), amount);
      await user.selectOptions(within(dialog()).getByLabelText('Category'), 'Groceries');
      await user.click(within(dialog()).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    };
    await add('20');
    expect(
      await screen.findByText(
        'Groceries is over budget for August by $10.00. Your total budget is over for August by $5.00.',
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId('money-badge')).toHaveTextContent('Money2, 2 budgets over'),
    );
    expect(screen.getByRole('button', { name: /^Menu/ })).toHaveAccessibleName('Menu, 2 budgets over');

    // Already over: no new toast.
    await add('5');
    await waitFor(() => expect(screen.getAllByRole('status')).toHaveLength(1));
  });

  it('labels recurring items due and budgets over together', async () => {
    await open(async (repos) => {
      await repos.recurringItems.create({
        name: 'Phone',
        type: 'expense',
        amountCents: 4500,
        accountId: ids.checking!,
        frequency: 'monthly',
        firstDate: '2026-01-14',
        nextDue: '2026-08-14',
      });
      await repos.budgets.set(CAT.groceries, '2026-08', 100, false);
      await spend(repos, 200, '2026-08-02', CAT.groceries);
    }, '/money');
    await waitFor(() =>
      expect(screen.getByTestId('money-badge')).toHaveTextContent(
        'Money2, 1 recurring item due, 1 budget over',
      ),
    );
  });
});
