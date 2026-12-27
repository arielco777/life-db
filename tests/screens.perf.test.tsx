// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { seedLargeDataset, seedMoney, type SeedOptions } from './fixtures/seed';
import { renderWithApp } from './render';
import { App } from '@/app/App';

/**
 * NFR-1 budgets measured on the screens themselves (task 9.6): 5 years × 30 habits plus
 * 3,000 journal entries, real repositories over SQLite, React rendering into jsdom.
 * jsdom is slower than the app's webview at DOM work, so passing here leaves headroom;
 * what it doesn't include is Tauri's IPC hop per query (well under a millisecond each).
 * The data layer's own share is in data.perf.test.ts.
 */
const BUDGET = {
  month: 200,
  day: 150,
  save: 50,
  search: 300,
  analytics: 1000,
  analyticsV2: 300,
  allTime: 500,
  history: 200,
  connections: 500,
  connectionsAll: 1500,
  compare: 100,
  goalPage: 200,
  goalsTab: 300,
  timeline: 500,
  timelineYear: 200,
  timelineFilter: 100,
  money: 300,
  moneyFilter: 200,
  moneySave: 100,
  budgets: 300,
  budgetMonth: 200,
  budgetSave: 100,
  netWorth: 300,
  payoff: 50,
  savingsGoalPage: 300,
};
/**
 * Shared CI runners are slower and noisier than a desktop, and these tests run React's
 * development build; locally the budgets apply as written. Typical local times: month
 * ~190 ms, day ~60 ms, save ~35 ms; goals ~40 ms, events ~85 ms, analytics ~135 ms (a year
 * ~185 ms), search ~185 ms after typing pauses.
 */
const SLACK = process.env.CI ? 2 : 1;
const SLOW = { timeout: 10_000 };

async function openSeeded(route: string, seed?: SeedOptions, money = false) {
  return renderWithApp(
    async ({ repos, driver }) => {
      await seedLargeDataset(driver, seed);
      if (money) await seedMoney(driver);
      await repos.settings.set('onboarding.completed', true);
      return <App />;
    },
    { route },
  );
}

/** Milliseconds from `action` until `done` passes. */
async function timeUntil(action: () => unknown, done: () => void) {
  const t0 = performance.now();
  await action();
  await waitFor(done, { ...SLOW, interval: 5 });
  return performance.now() - t0;
}

describe('screen performance on a multi-year dataset (NFR-1, task 9.6)', () => {
  it(`switching months renders the full grid in < ${BUDGET.month} ms`, async () => {
    const app = await openSeeded('/month/2026-08');
    await screen.findByRole('heading', { name: 'August 2026' }, SLOW);
    await screen.findByRole('grid', {}, SLOW);
    // Warm-up month switch (first render of lazy paths, JIT), then three measured ones. The
    // median is compared, so one garbage-collection pause doesn't fail the run.
    await app.user.click(screen.getByRole('link', { name: 'Previous month' }));
    await screen.findByRole('heading', { name: 'July 2026' }, SLOW);
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(31 + 2), SLOW);

    const times: number[] = [];
    for (const [name, days] of [
      ['June 2026', 30],
      ['May 2026', 31],
      ['April 2026', 30],
    ] as const) {
      times.push(
        await timeUntil(
          () => app.user.click(screen.getByRole('link', { name: 'Previous month' })),
          () => {
            expect(screen.getByRole('heading', { name })).toBeInTheDocument();
            const rows = screen.getAllByRole('row');
            expect(rows).toHaveLength(days + 2); // header + days + summary
            expect(within(rows[1]!).getAllByRole('gridcell')).toHaveLength(30);
          },
        ),
      );
    }
    const ms = [...times].sort((a, b) => a - b)[1]!;
    console.info(
      `month switch: ${ms.toFixed(0)} ms (median of ${times.map((t) => t.toFixed(0)).join(', ')})`,
    );
    expect(ms).toBeLessThan(BUDGET.month * SLACK);
  }, 60_000);

  it(`the daily view renders every habit in < ${BUDGET.day} ms, and a save shows in < ${BUDGET.save} ms`, async () => {
    const app = await openSeeded('/day/2026-08-13');
    await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0), SLOW);

    const day = await timeUntil(
      () => app.user.click(screen.getByRole('link', { name: 'Previous day' })),
      () => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/August 12/);
        expect(screen.getByRole('checkbox', { name: /^Habit 1,/ })).toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: /^Habit 29,/ })).toBeInTheDocument();
      },
    );
    console.info(`day switch: ${day.toFixed(0)} ms`);
    expect(day).toBeLessThan(BUDGET.day * SLACK);

    const box = screen.getByRole('checkbox', { name: /^Habit 1,/ });
    const before = box.getAttribute('aria-checked');
    const save = await timeUntil(
      () => app.user.click(box),
      () =>
        expect(screen.getByRole('checkbox', { name: /^Habit 1,/ })).not.toHaveAttribute(
          'aria-checked',
          before!,
        ),
    );
    console.info(`save shown: ${save.toFixed(0)} ms`);
    expect(save).toBeLessThan(BUDGET.save * SLACK);
  }, 60_000);

  // V1.1 screens (task 15.1). NFR-1 names no budget for them; these hold them to the same
  // feel as the month view. Search's budget (300 ms) starts once typing pauses (150 ms).
  it('V1.1 screens: goals, events, analytics and search stay quick', async () => {
    const app = await openSeeded('/day/2026-08-13');
    await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0), SLOW);
    const nav = (name: string) => app.user.click(screen.getByRole('link', { name }));

    const goals = await timeUntil(
      () => nav('Goals'),
      () => expect(screen.getByRole('list', { name: 'Active goals' })).toBeInTheDocument(),
    );
    const events = await timeUntil(
      () => nav('Events'),
      () => expect(screen.getByRole('list', { name: 'Events in 2026' })).toBeInTheDocument(),
    );
    // Analytics opens on Overview (ANL-8); the habit cards are on the Habits tab.
    await nav('Analytics');
    await screen.findByRole('tab', { name: 'Habits' }, SLOW);
    const analytics = await timeUntil(
      () => app.user.click(screen.getByRole('tab', { name: 'Habits' })),
      () => expect(screen.getAllByRole('article')).toHaveLength(30),
    );
    const year = await timeUntil(
      () => app.user.click(screen.getByRole('radio', { name: 'Year' })),
      () => expect(screen.getAllByRole('group', { name: /, by week[.,]/ })).toHaveLength(30),
    );

    // The navigation's search box (V2.0.1, SRCH-6): results open beside it.
    // Queries are scoped to the results: the Analytics page is still on screen behind them, and
    // role queries over its 30 charts would time the test's own polling.
    const box = screen.getByRole('combobox', { name: 'Search' });
    const listbox = screen.getByRole('listbox', { name: 'Search results', hidden: true });
    await app.user.type(box, 'walk');
    const typed = performance.now();
    await waitFor(
      () => expect(within(listbox).getByRole('group', { name: /^Journal/ })).toBeInTheDocument(),
      {
        ...SLOW,
        interval: 5,
      },
    );
    const search = performance.now() - typed;

    // NFR-25: browsing by one filter, nothing typed. Filters apply at once (no typing pause).
    await app.user.clear(box);
    await app.user.click(screen.getByRole('button', { name: 'Filters' }));
    // The dataset has no categories, so "No category" matches every record: the heaviest case.
    const browse = await timeUntil(
      () =>
        app.user.selectOptions(
          within(screen.getByRole('group', { name: 'Search filters' })).getByLabelText('Category'),
          'No category',
        ),
      () => expect(within(listbox).getAllByRole('group').length).toBeGreaterThan(0),
    );

    console.info(
      `goals: ${goals.toFixed(0)} ms, events: ${events.toFixed(0)} ms, analytics month: ${analytics.toFixed(0)} ms, ` +
        `year: ${year.toFixed(0)} ms, search after typing: ${search.toFixed(0)} ms, browse: ${browse.toFixed(0)} ms`,
    );
    expect(goals).toBeLessThan(BUDGET.month * SLACK);
    expect(events).toBeLessThan(BUDGET.month * SLACK);
    expect(analytics).toBeLessThan(BUDGET.analytics * SLACK);
    expect(year).toBeLessThan(BUDGET.analytics * SLACK);
    expect(search).toBeLessThan((BUDGET.search + 150) * SLACK);
    expect(browse).toBeLessThan(BUDGET.search * SLACK);
  }, 120_000);

  // NFR-21 (V2.0): Analytics with What changed and trends in under 300 ms for a period, and
  // under 500 ms for All time (five years, charted by month).
  it(`Analytics with trends: a period < ${BUDGET.analyticsV2} ms, All time < ${BUDGET.allTime} ms`, async () => {
    const app = await openSeeded('/day/2026-08-13');
    await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0), SLOW);
    // Warm-up visit: first render of the analytics code paths.
    await app.user.click(screen.getByRole('link', { name: 'Analytics' }));
    await screen.findByRole('region', { name: 'What changed' }, SLOW);
    await app.user.click(screen.getByRole('tab', { name: 'Habits' }));
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(30), SLOW);
    await app.user.click(screen.getByRole('link', { name: 'Today' }));
    await screen.findByRole('heading', { level: 1 }, SLOW);

    // ANL-8: What changed is on Overview, the cards with trends on Habits; each within budget.
    const overview = await timeUntil(
      () => app.user.click(screen.getByRole('link', { name: 'Analytics' })),
      () => expect(screen.getByRole('region', { name: 'What changed' })).toBeInTheDocument(),
    );
    const month = await timeUntil(
      () => app.user.click(screen.getByRole('tab', { name: 'Habits' })),
      () => expect(screen.getAllByRole('article')).toHaveLength(30),
    );
    const all = await timeUntil(
      () => app.user.click(screen.getByRole('radio', { name: 'All time' })),
      () => expect(screen.getAllByRole('group', { name: /, by month/ })).toHaveLength(30),
    );
    console.info(
      `analytics with trends: overview ${overview.toFixed(0)} ms, month ${month.toFixed(0)} ms, all time ${all.toFixed(0)} ms`,
    );
    expect(overview).toBeLessThan(BUDGET.analyticsV2 * SLACK);
    expect(month).toBeLessThan(BUDGET.analyticsV2 * SLACK);
    expect(all).toBeLessThan(BUDGET.allTime * SLACK);
  }, 120_000);

  // NFR-22 (V2.0): a 5-year habit's history (lifetime chart by month, a row per year, best
  // and worst months, records) in under 200 ms, measured with the habit page it lives on.
  it(`a habit's history renders in < ${BUDGET.history} ms`, async () => {
    const app = await openSeeded('/habits');
    const link = await screen.findByRole('link', { name: 'Habit 1' }, SLOW);
    const ms = await timeUntil(
      () => app.user.click(link),
      () => {
        const years = screen.getByRole('table', { name: 'Habit 1, year by year' });
        expect(within(years).getAllByRole('row').length).toBeGreaterThanOrEqual(6);
        expect(screen.getByRole('group', { name: /^Habit 1, whole history, by month/ })).toBeInTheDocument();
      },
    );
    console.info(`habit page with history: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(BUDGET.history * SLACK);
  }, 120_000);

  // NFR-27 (V2.1): Connections' strongest list in < 500 ms for 90 days and < 1.5 s for All
  // time, and a Compare result in < 100 ms after a choice changes.
  it(`Connections: 90 days < ${BUDGET.connections} ms, All time < ${BUDGET.connectionsAll} ms, Compare < ${BUDGET.compare} ms`, async () => {
    const app = await openSeeded('/day/2026-08-13');
    await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0), SLOW);
    await app.user.click(screen.getByRole('link', { name: 'Analytics' }));
    await screen.findByRole('tab', { name: 'Connections' }, SLOW);
    const list = () => screen.getByRole('region', { name: 'Strongest connections' });
    const ready = () => expect(within(list()).queryByText('Looking for connections…')).toBeNull();

    const recent = await timeUntil(
      () => app.user.click(screen.getByRole('tab', { name: 'Connections' })),
      ready,
    );
    const all = await timeUntil(() => app.user.click(screen.getByRole('radio', { name: 'All time' })), ready);

    // Compare: a habit against another, then a change of timing.
    const section = screen.getByRole('region', { name: 'Compare' });
    await app.user.selectOptions(within(section).getByLabelText('When'), 'Habit 1');
    const lookAt = within(section).getByLabelText('Look at');
    const compareMs = await timeUntil(
      () => app.user.selectOptions(lookAt, 'Habit 2'),
      () => expect(within(section).getAllByRole('definition')).toHaveLength(2),
    );
    const timing = await timeUntil(
      () => app.user.selectOptions(within(section).getByLabelText('Timing'), 'Next day'),
      () => expect(within(section).getByText(/^The day after/)).toBeInTheDocument(),
    );
    console.info(
      `connections: 90 days ${recent.toFixed(0)} ms, all time ${all.toFixed(0)} ms, compare ${compareMs.toFixed(0)} ms, timing ${timing.toFixed(0)} ms`,
    );
    expect(recent).toBeLessThan(BUDGET.connections * SLACK);
    expect(all).toBeLessThan(BUDGET.connectionsAll * SLACK);
    expect(compareMs).toBeLessThan(BUDGET.compare * SLACK);
    expect(timing).toBeLessThan(BUDGET.compare * SLACK);
  }, 120_000);

  // NFR-30 (V2.2): a goal page with its pace, chart and linked habits under 200 ms; the Goals
  // tab with the Pace column under 300 ms, on NFR-1's dataset plus 50 goals with 3 years of
  // history. Only this test adds them, so the other budgets keep measuring NFR-1's dataset.
  it(`goal pace: a goal page < ${BUDGET.goalPage} ms, the Goals tab < ${BUDGET.goalsTab} ms`, async () => {
    const app = await openSeeded('/goals', { goalsWithHistory: 50 });
    await screen.findByRole('list', { name: 'Active goals' }, SLOW);
    const nav = (name: string) => app.user.click(screen.getByRole('link', { name }));
    const openGoal = (n: number) =>
      timeUntil(
        () => app.user.click(screen.getByRole('link', { name: `Paced goal ${n}` })),
        () => {
          const pace = screen.getByRole('region', { name: 'Pace' });
          expect(within(pace).getByText(/^\d+ of \d+ pages ·/)).toBeInTheDocument();
          expect(within(pace).getByRole('group', { name: /^Paced goal \d+, progress/ })).toBeInTheDocument();
          expect(
            within(screen.getByRole('list', { name: 'Linked habits' })).getAllByText(/\(30 days\)/),
          ).toHaveLength(2);
        },
      );
    // Warm-up, then the median of three.
    await openGoal(1);
    const times: number[] = [];
    for (const n of [2, 3, 4]) {
      await nav('Goals');
      await screen.findByRole('list', { name: 'Active goals' }, SLOW);
      times.push(await openGoal(n));
    }
    const goalPage = [...times].sort((a, b) => a - b)[1]!;

    await nav('Analytics');
    await screen.findByRole('tab', { name: 'Goals' }, SLOW);
    const goalsTab = await timeUntil(
      () => app.user.click(screen.getByRole('tab', { name: 'Goals' })),
      () => {
        const table = screen.getByRole('table', {
          name: 'Goals with status, progress, pace and target date',
        });
        expect(within(table).getAllByText(/^(Behind|On track|Ahead|Reached)$/).length).toBeGreaterThanOrEqual(
          50,
        );
      },
    );
    console.info(
      `goal page: ${goalPage.toFixed(0)} ms (median of ${times.map((t) => t.toFixed(0)).join(', ')}), ` +
        `Goals tab: ${goalsTab.toFixed(0)} ms`,
    );
    expect(goalPage).toBeLessThan(BUDGET.goalPage * SLACK);
    expect(goalsTab).toBeLessThan(BUDGET.goalsTab * SLACK);
  }, 120_000);

  // NFR-33 (V1.2.4): the daily view with ~110 goals qualifying (NFR-1's dataset plus 50 active
  // goals linked to 2 habits each), collapsed and expanded, against NFR-1's budgets. Kept here
  // with its own seed flag so the shared defaults can't drop it.
  it(`many linked goals: day switch < ${BUDGET.day} ms and save < ${BUDGET.save} ms, collapsed and expanded`, async () => {
    const app = await openSeeded('/day/2026-08-13', { manyLinkedGoals: 50 });
    await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0), SLOW);
    await screen.findByRole('list', { name: 'Goals' }, SLOW);

    /** Day switch back one day, then a save, timed. */
    const measure = async (heading: RegExp) => {
      const day = await timeUntil(
        () => app.user.click(screen.getByRole('link', { name: 'Previous day' })),
        () => {
          expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(heading);
          expect(screen.getByRole('checkbox', { name: /^Habit 29,/ })).toBeInTheDocument();
          expect(screen.getByRole('list', { name: 'Goals' })).toBeInTheDocument();
        },
      );
      const box = screen.getByRole('checkbox', { name: /^Habit 1,/ });
      const before = box.getAttribute('aria-checked');
      const save = await timeUntil(
        () => app.user.click(box),
        () =>
          expect(screen.getByRole('checkbox', { name: /^Habit 1,/ })).not.toHaveAttribute(
            'aria-checked',
            before!,
          ),
      );
      return { day, save };
    };

    const collapsed = await measure(/August 12/);
    expect(within(screen.getByRole('list', { name: 'Goals' })).getAllByRole('link')).toHaveLength(5);
    const total = Number(
      /of (\d+)\)/.exec(screen.getByRole('heading', { name: /^Goals \(/ }).textContent!)![1],
    );
    expect(total).toBeGreaterThan(50);
    await app.user.click(screen.getByRole('button', { name: `Show ${total - 5} more goals` }));
    const expanded = await measure(/August 11/);
    expect(within(screen.getByRole('list', { name: 'Goals' })).getAllByRole('link').length).toBeGreaterThan(
      50,
    );

    console.info(
      `many linked goals: collapsed day ${collapsed.day.toFixed(0)} ms, save ${collapsed.save.toFixed(0)} ms; ` +
        `expanded day ${expanded.day.toFixed(0)} ms, save ${expanded.save.toFixed(0)} ms`,
    );
    for (const m of [collapsed, expanded]) {
      expect(m.day).toBeLessThan(BUDGET.day * SLACK);
      expect(m.save).toBeLessThan(BUDGET.save * SLACK);
    }
  }, 60_000);
  // NFR-35 (V1.2.6): the Timeline's first two years under 500 ms, an older year under 200 ms
  // and a filter change under 100 ms, on NFR-1's dataset plus 50 goals with history.
  it(`timeline: first two years < ${BUDGET.timeline} ms, an older year < ${BUDGET.timelineYear} ms, a filter < ${BUDGET.timelineFilter} ms`, async () => {
    const app = await openSeeded('/day/2026-08-13', { goalsWithHistory: 50 });
    await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0), SLOW);
    const years = () => screen.queryAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    const thisYear = String(new Date().getFullYear());
    const firstTwo = () => {
      expect(years()).toEqual([thisYear, String(Number(thisYear) - 1)]);
      expect(screen.getAllByRole('listitem').length).toBeGreaterThan(10);
    };
    // Warm-up visit: first render of the timeline code paths.
    await app.user.click(screen.getByRole('link', { name: 'Timeline' }));
    await waitFor(firstTwo, SLOW);
    await app.user.click(screen.getByRole('link', { name: 'Today' }));
    await screen.findByRole('heading', { level: 1 }, SLOW);

    const first = await timeUntil(
      () => app.user.click(screen.getByRole('link', { name: 'Timeline' })),
      firstTwo,
    );
    const older = await timeUntil(
      () => app.user.click(screen.getByRole('button', { name: 'Show earlier years' })),
      () => expect(years()).toHaveLength(3),
    );
    const events = () => document.querySelectorAll('.timeline-kind.kind-event').length;
    expect(events()).toBeGreaterThan(0);
    const filter = await timeUntil(
      () => app.user.click(screen.getByRole('checkbox', { name: 'Events' })),
      () => expect(events()).toBe(0),
    );
    console.info(
      `timeline: first two years ${first.toFixed(0)} ms, an older year ${older.toFixed(0)} ms, filter ${filter.toFixed(0)} ms`,
    );
    expect(first).toBeLessThan(BUDGET.timeline * SLACK);
    expect(older).toBeLessThan(BUDGET.timelineYear * SLACK);
    expect(filter).toBeLessThan(BUDGET.timelineFilter * SLACK);
  }, 120_000);

  it(`Money: Overview, Months and 100 transactions < ${BUDGET.money} ms, a filter < ${BUDGET.moneyFilter} ms, a save < ${BUDGET.moneySave} ms (NFR-38)`, async () => {
    // The Money dataset's today, so its due items are due and a save dated today is allowed.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 7, 14, 12, 0) });
    try {
      const app = await openSeeded('/day/2026-08-13', {}, true);
      await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0), SLOW);
      const overviewReady = () => {
        expect(screen.getByRole('list', { name: 'Due now' })).toBeInTheDocument();
        expect(screen.getByRole('list', { name: 'Latest transactions' }).children).toHaveLength(10);
        expect(screen.getByRole('table').textContent).toMatch(/Net worth−?\$/);
        expect(screen.getByRole('table').textContent).not.toContain('…');
      };
      // Warm-up visits: first render of the Money code paths.
      await app.user.click(screen.getByRole('link', { name: /^Money/ }));
      await waitFor(overviewReady, SLOW);
      await app.user.click(screen.getByRole('link', { name: 'Today' }));
      await screen.findByRole('heading', { level: 1 }, SLOW);

      const overview = await timeUntil(
        () => app.user.click(screen.getByRole('link', { name: /^Money/ })),
        overviewReady,
      );
      const months = await timeUntil(
        () => app.user.click(screen.getByRole('tab', { name: 'Months' })),
        () => {
          expect(
            screen.getByRole('table', { name: 'Income and expenses by month' }).querySelectorAll('tbody tr'),
          ).toHaveLength(12);
          expect(screen.getByRole('list', { name: 'Expenses by category' }).children.length).toBeGreaterThan(
            5,
          );
        },
      );
      const rows = () => screen.queryAllByRole('button', { name: /, [−+]?\$[\d,]+\.\d\d$/ }).length;
      const list = await timeUntil(
        () => app.user.click(screen.getByRole('tab', { name: 'Transactions' })),
        () => {
          expect(rows()).toBe(100);
          expect(screen.getByText(/^Showing 100 of /)).toBeInTheDocument();
        },
      );
      const before = screen.getByText(/^Showing 100 of /).textContent;
      const filter = await timeUntil(
        () => app.user.selectOptions(screen.getByLabelText('Type'), 'Transfers'),
        () => {
          expect(screen.getByText(/^Showing 100 of /).textContent).not.toBe(before);
          expect(screen.queryAllByRole('button', { name: /^\w+ \d+, Transfer, / }).length).toBe(100);
        },
      );

      // A save: from Save until the Overview's balances and month show it.
      await app.user.click(screen.getByRole('tab', { name: 'Overview' }));
      await waitFor(overviewReady, SLOW);
      const cell = () => screen.getAllByRole('row')[1]!.querySelectorAll('td')[2]!.textContent;
      const balance = cell();
      await app.user.click(screen.getByRole('button', { name: '+ Add transaction' }));
      const dialog = screen.getByRole('dialog');
      await app.user.click(within(dialog).getByRole('radio', { name: 'Expense' }));
      await app.user.type(within(dialog).getByLabelText('Amount'), '12.34');
      await app.user.selectOptions(within(dialog).getByLabelText('Account'), 'Account 1');
      const save = await timeUntil(
        () => app.user.click(within(dialog).getByRole('button', { name: 'Save' })),
        () => {
          expect(screen.queryByRole('dialog')).toBeNull();
          expect(cell()).not.toBe(balance);
        },
      );
      console.info(
        `money: overview ${overview.toFixed(0)} ms, months ${months.toFixed(0)} ms, transactions ${list.toFixed(0)} ms, filter ${filter.toFixed(0)} ms, save ${save.toFixed(0)} ms`,
      );
      expect(overview).toBeLessThan(BUDGET.money * SLACK);
      expect(months).toBeLessThan(BUDGET.money * SLACK);
      expect(list).toBeLessThan(BUDGET.money * SLACK);
      expect(filter).toBeLessThan(BUDGET.moneyFilter * SLACK);
      expect(save).toBeLessThan(BUDGET.moneySave * SLACK);
    } finally {
      vi.useRealTimers();
    }
  }, 120_000);
  it(`Budgets: the tab and the Overview with budgets < ${BUDGET.budgets} ms, a month < ${BUDGET.budgetMonth} ms, budgets after a save < ${BUDGET.budgetSave} ms (NFR-42)`, async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 7, 14, 12, 0) });
    try {
      const app = await openSeeded('/day/2026-08-13', {}, true);
      await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0), SLOW);
      const overviewReady = () => {
        expect(screen.getByRole('list', { name: 'Budgets · August' }).children.length).toBeGreaterThan(0);
        expect(screen.getByRole('table').textContent).not.toContain('…');
      };
      const tabReady = (month: string) => () => {
        expect(screen.getByRole('list', { name: `Budgets for ${month}` }).children).toHaveLength(40);
      };
      // Warm-up visits.
      await app.user.click(screen.getByRole('link', { name: /^Money/ }));
      await waitFor(overviewReady, SLOW);
      await app.user.click(screen.getByRole('tab', { name: 'Budgets' }));
      await waitFor(tabReady('August 2026'), SLOW);
      await app.user.click(screen.getByRole('link', { name: 'Today' }));
      await screen.findByRole('heading', { level: 1 }, SLOW);

      const overview = await timeUntil(
        () => app.user.click(screen.getByRole('link', { name: /^Money/ })),
        overviewReady,
      );
      const tab = await timeUntil(
        () => app.user.click(screen.getByRole('tab', { name: 'Budgets' })),
        tabReady('August 2026'),
      );
      const month = await timeUntil(
        () => app.user.click(screen.getByRole('button', { name: 'Previous month' })),
        tabReady('July 2026'),
      );
      await app.user.click(screen.getByRole('button', { name: 'Next month' }));
      await waitFor(tabReady('August 2026'), SLOW);

      // A save: from Save until the total budget's row shows it.
      const total = () => screen.getByRole('button', { name: /^Total budget: / }).getAttribute('aria-label');
      const before = total();
      await app.user.click(screen.getByRole('button', { name: '+ Add transaction' }));
      const dialog = screen.getByRole('dialog');
      await app.user.click(within(dialog).getByRole('radio', { name: 'Expense' }));
      await app.user.type(within(dialog).getByLabelText('Amount'), '12.34');
      await app.user.selectOptions(within(dialog).getByLabelText('Account'), 'Account 1');
      const save = await timeUntil(
        () => app.user.click(within(dialog).getByRole('button', { name: 'Save' })),
        () => {
          expect(screen.queryByRole('dialog')).toBeNull();
          expect(total()).not.toBe(before);
        },
      );
      console.info(
        `budgets: overview ${overview.toFixed(0)} ms, tab ${tab.toFixed(0)} ms, month ${month.toFixed(0)} ms, save ${save.toFixed(0)} ms`,
      );
      expect(overview).toBeLessThan(BUDGET.budgets * SLACK);
      expect(tab).toBeLessThan(BUDGET.budgets * SLACK);
      expect(month).toBeLessThan(BUDGET.budgetMonth * SLACK);
      expect(save).toBeLessThan(BUDGET.budgetSave * SLACK);
    } finally {
      vi.useRealTimers();
    }
  }, 120_000);
  it(`Net worth: the tab with all time < ${BUDGET.netWorth} ms, Pay more < ${BUDGET.payoff} ms, a savings goal's page < ${BUDGET.savingsGoalPage} ms (NFR-45)`, async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 7, 14, 12, 0) });
    try {
      const app = await openSeeded('/day/2026-08-13', {}, true);
      await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0), SLOW);
      const tabReady = () => {
        // 8 years of month ends (the loans are the oldest accounts), and every loan's estimate.
        expect(
          screen
            .getByRole('table', { name: 'Net worth at the end of each month' })
            .querySelectorAll('tbody tr'),
        ).toHaveLength(8 * 12 + 1);
        expect(within(screen.getByRole('region', { name: 'Paying off' })).getAllByRole('link')).toHaveLength(
          3,
        );
      };
      // Warm-up visit.
      await app.user.click(screen.getByRole('link', { name: /^Money/ }));
      await app.user.click(await screen.findByRole('tab', { name: 'Net worth' }, SLOW));
      await app.user.click(await screen.findByRole('radio', { name: 'All time' }, SLOW));
      await waitFor(tabReady, SLOW);
      await app.user.click(screen.getByRole('link', { name: 'Today' }));
      await screen.findByRole('heading', { level: 1 }, SLOW);

      // Money opens on the Overview; then the tab and All time.
      await app.user.click(screen.getByRole('link', { name: /^Money/ }));
      await screen.findByRole('tab', { name: 'Net worth' }, SLOW);
      const netWorth = await timeUntil(async () => {
        await app.user.click(screen.getByRole('tab', { name: 'Net worth' }));
        await app.user.click(screen.getByRole('radio', { name: 'All time' }));
      }, tabReady);

      // Pay more on a loan: from the last key until the live region shows the new estimate.
      await app.user.click(
        within(screen.getByRole('region', { name: 'Paying off' })).getByRole('link', { name: 'Loan 3' }),
      );
      const more = await screen.findByLabelText('Pay more each month', {}, SLOW);
      await app.user.type(more, '10');
      const live = () => document.querySelector('.payoff-more')!.textContent;
      await waitFor(() => expect(live()).toMatch(/sooner/), SLOW);
      const before = live();
      const payMore = await timeUntil(
        () => app.user.type(more, '0'),
        () => expect(live()).not.toBe(before),
      );
      // The debounce (150 ms) is a wait for typing to stop, not work; the update itself is measured.
      const payMoreWork = payMore - 150;

      // A savings goal's page, pace included.
      await app.user.click(screen.getByRole('link', { name: /^Goals/ }));
      await screen.findByRole('link', { name: 'Savings goal 3' }, SLOW);
      const goalReady = () => {
        expect(screen.getByRole('heading', { level: 1, name: 'Savings goal 3' })).toBeInTheDocument();
        expect(screen.getByRole('region', { name: 'Pace' }).querySelector('.chart-frame')).not.toBeNull();
      };
      await app.user.click(screen.getByRole('link', { name: 'Savings goal 3' }));
      await waitFor(goalReady, SLOW);
      await app.user.click(screen.getByRole('link', { name: /^Goals/ }));
      await screen.findByRole('link', { name: 'Savings goal 3' }, SLOW);
      const goal = await timeUntil(
        () => app.user.click(screen.getByRole('link', { name: 'Savings goal 3' })),
        goalReady,
      );

      console.info(
        `net worth: tab ${netWorth.toFixed(0)} ms, pay more ${payMoreWork.toFixed(0)} ms (+150 ms debounce), savings goal page ${goal.toFixed(0)} ms`,
      );
      expect(netWorth).toBeLessThan(BUDGET.netWorth * SLACK);
      expect(payMoreWork).toBeLessThan(BUDGET.payoff * SLACK);
      expect(goal).toBeLessThan(BUDGET.savingsGoalPage * SLACK);
    } finally {
      vi.useRealTimers();
    }
  }, 120_000);
});
