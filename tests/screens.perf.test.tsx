// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { seedLargeDataset, seedMoney, type SeedOptions } from './fixtures/seed';
import { renderWithApp } from './render';
import { expectQuick } from './timing';
import { App } from '@/app/App';
import { SEARCH_DEBOUNCE_MS } from '@/features/search/hooks';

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

/**
 * NFR-58: every step runs three times and is judged by the median, with one retry
 * (tests/timing.ts). Each `run` first puts the screen back where the step starts, untimed.
 * A step measured on a first visit drops the cached data it would reuse (`forget`), so a
 * repeat is a first visit too; a step measured after a warm-up visit keeps it.
 */
const quick = (label: string, budget: number, run: (i: number) => Promise<number>) =>
  expectQuick(label, budget * SLACK, run);

async function openSeeded(route: string, seed?: SeedOptions, money = false) {
  const app = await renderWithApp(
    async ({ repos, driver }) => {
      await seedLargeDataset(driver, seed);
      if (money) await seedMoney(driver);
      await repos.settings.set('onboarding.completed', true);
      return <App />;
    },
    { route },
  );
  const nav = (name: string | RegExp) => app.user.click(screen.getByRole('link', { name }));
  return {
    ...app,
    nav,
    /** Drops the cached data no screen shows now, so the next visit loads it again. */
    forget: () => app.queryClient.removeQueries({ type: 'inactive' }),
    /** Goes to the daily view and waits for it. */
    toToday: async () => {
      await nav('Today');
      await screen.findByRole('link', { name: 'Previous day' }, SLOW);
    },
  };
}

/** Milliseconds from `action` until `done` passes. */
async function timeUntil(action: () => unknown, done: () => void) {
  const t0 = performance.now();
  await action();
  await waitFor(done, { ...SLOW, interval: 5 });
  return performance.now() - t0;
}

const dayHeading = () => screen.getByRole('heading', { level: 1 }).textContent;

/** Back one day: from the click until the day before shows `ready`. */
const previousDay = (app: Awaited<ReturnType<typeof openSeeded>>, ready: () => void) => {
  const before = dayHeading();
  return timeUntil(
    () => app.user.click(screen.getByRole('link', { name: 'Previous day' })),
    () => {
      expect(dayHeading()).not.toBe(before);
      ready();
    },
  );
};

/** Ticks or unticks Habit 1: from the click until its box shows it. */
const toggleHabit1 = (app: Awaited<ReturnType<typeof openSeeded>>) => {
  const box = screen.getByRole('checkbox', { name: /^Habit 1,/ });
  const before = box.getAttribute('aria-checked');
  return timeUntil(
    () => app.user.click(box),
    () =>
      expect(screen.getByRole('checkbox', { name: /^Habit 1,/ })).not.toHaveAttribute(
        'aria-checked',
        before!,
      ),
  );
};

/** "June 2026" and its day count, `back` months before July 2026. */
const monthBefore = (back: number) => {
  const d = new Date(2026, 6 - back, 1);
  return {
    name: d.toLocaleString('en-US', { month: 'long', year: 'numeric' }),
    days: new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(),
  };
};

describe('screen performance on a multi-year dataset (NFR-1, task 9.6)', () => {
  it(`switching months renders the full grid in < ${BUDGET.month} ms`, async () => {
    const app = await openSeeded('/month/2026-08');
    await screen.findByRole('heading', { name: 'August 2026' }, SLOW);
    await screen.findByRole('grid', {}, SLOW);
    // Warm-up month switch (first render of lazy paths, JIT).
    await app.user.click(screen.getByRole('link', { name: 'Previous month' }));
    await screen.findByRole('heading', { name: 'July 2026' }, SLOW);
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(31 + 2), SLOW);

    // Each run goes back one more month, so each is a month not loaded before.
    await quick('month switch', BUDGET.month, (i) => {
      const { name, days } = monthBefore(i + 1);
      return timeUntil(
        () => app.user.click(screen.getByRole('link', { name: 'Previous month' })),
        () => {
          expect(screen.getByRole('heading', { name })).toBeInTheDocument();
          const rows = screen.getAllByRole('row');
          expect(rows).toHaveLength(days + 2); // header + days + summary
          expect(within(rows[1]!).getAllByRole('gridcell')).toHaveLength(30);
        },
      );
    });
  }, 60_000);

  it(`the daily view renders every habit in < ${BUDGET.day} ms, and a save shows in < ${BUDGET.save} ms`, async () => {
    const app = await openSeeded('/day/2026-08-13');
    await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0), SLOW);

    await quick('day switch', BUDGET.day, () =>
      previousDay(app, () => {
        expect(screen.getByRole('checkbox', { name: /^Habit 1,/ })).toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: /^Habit 29,/ })).toBeInTheDocument();
      }),
    );
    await quick('save shown', BUDGET.save, () => toggleHabit1(app));
  }, 60_000);

  // V1.1 screens (task 15.1). NFR-1 names no budget for them; these hold them to the same
  // feel as the month view. Search's budget (300 ms) starts once typing pauses (150 ms).
  it('V1.1 screens: goals, events, analytics and search stay quick', async () => {
    const app = await openSeeded('/day/2026-08-13');
    await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0), SLOW);
    const visit = (name: string, ready: () => void) => async () => {
      await app.toToday();
      app.forget();
      return timeUntil(() => app.nav(name), ready);
    };

    await quick(
      'goals',
      BUDGET.month,
      visit('Goals', () => expect(screen.getByRole('list', { name: 'Active goals' })).toBeInTheDocument()),
    );
    await quick(
      'events',
      BUDGET.month,
      visit('Events', () => expect(screen.getByRole('list', { name: 'Events in 2026' })).toBeInTheDocument()),
    );

    // Analytics opens on Overview (ANL-8); the habit cards are on the Habits tab.
    await app.nav('Analytics');
    await screen.findByRole('tab', { name: 'Habits' }, SLOW);
    const cards = (by: RegExp) => () => expect(screen.getAllByRole('group', { name: by })).toHaveLength(30);
    await quick('analytics month', BUDGET.analytics, async () => {
      await app.user.click(screen.getByRole('tab', { name: 'Overview' }));
      await screen.findByRole('region', { name: 'What changed' }, SLOW);
      app.forget();
      return timeUntil(
        () => app.user.click(screen.getByRole('tab', { name: 'Habits' })),
        () => expect(screen.getAllByRole('article')).toHaveLength(30),
      );
    });
    await quick('analytics year', BUDGET.analytics, async () => {
      await app.user.click(screen.getByRole('radio', { name: 'Month' }));
      await waitFor(cards(/, by day/), SLOW);
      app.forget();
      return timeUntil(
        () => app.user.click(screen.getByRole('radio', { name: 'Year' })),
        cards(/, by week[.,]/),
      );
    });

    // The navigation's search box (V2.0.1, SRCH-6): results open beside it.
    // Queries are scoped to the results: the Analytics page is still on screen behind them, and
    // role queries over its 30 charts would time the test's own polling.
    const box = screen.getByRole('combobox', { name: 'Search' });
    const listbox = screen.getByRole('listbox', { name: 'Search results', hidden: true });
    const journal = () => within(listbox).queryByRole('group', { name: /^Journal/ });
    await quick('search after typing', BUDGET.search + 150, async () => {
      // Empty long enough for the search to drop "walk" (it waits for typing to pause).
      await app.user.clear(box);
      await new Promise((r) => setTimeout(r, SEARCH_DEBOUNCE_MS + 50));
      app.forget();
      await app.user.type(box, 'walk');
      const typed = performance.now();
      // Until fresh results show: the last ones stay on screen, marked, while new ones load.
      await waitFor(
        () => {
          expect(listbox).not.toHaveClass('refreshing');
          expect(journal()).toBeInTheDocument();
        },
        { ...SLOW, interval: 5 },
      );
      return performance.now() - typed;
    });

    // NFR-25: browsing by one filter, nothing typed. Filters apply at once (no typing pause).
    await app.user.clear(box);
    await app.user.click(screen.getByRole('button', { name: 'Filters' }));
    const category = () =>
      within(screen.getByRole('group', { name: 'Search filters' })).getByLabelText('Category');
    // The dataset has no categories, so "No category" matches every record: the heaviest case.
    await quick('browse', BUDGET.search, async () => {
      await app.user.selectOptions(category(), 'All categories');
      await waitFor(() => expect(within(listbox).queryAllByRole('group')).toHaveLength(0), SLOW);
      app.forget();
      return timeUntil(
        () => app.user.selectOptions(category(), 'No category'),
        () => {
          expect(listbox).not.toHaveClass('refreshing');
          expect(within(listbox).getAllByRole('group').length).toBeGreaterThan(0);
        },
      );
    });
  }, 120_000);

  // NFR-21 (V2.0): Analytics with What changed and trends in under 300 ms for a period, and
  // under 500 ms for All time (five years, charted by month).
  it(`Analytics with trends: a period < ${BUDGET.analyticsV2} ms, All time < ${BUDGET.allTime} ms`, async () => {
    const app = await openSeeded('/day/2026-08-13');
    await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0), SLOW);
    // Warm-up visit: first render of the analytics code paths.
    await app.nav('Analytics');
    await screen.findByRole('region', { name: 'What changed' }, SLOW);
    await app.user.click(screen.getByRole('tab', { name: 'Habits' }));
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(30), SLOW);

    // ANL-8: What changed is on Overview, the cards with trends on Habits; each within budget.
    const whatChanged = () =>
      expect(screen.getByRole('region', { name: 'What changed' })).toBeInTheDocument();
    await quick('analytics with trends: overview', BUDGET.analyticsV2, async () => {
      await app.toToday();
      return timeUntil(() => app.nav('Analytics'), whatChanged);
    });
    await quick('analytics with trends: month', BUDGET.analyticsV2, async () => {
      await app.user.click(screen.getByRole('tab', { name: 'Overview' }));
      await waitFor(whatChanged, SLOW);
      return timeUntil(
        () => app.user.click(screen.getByRole('tab', { name: 'Habits' })),
        () => expect(screen.getAllByRole('article')).toHaveLength(30),
      );
    });
    // All time wasn't part of the warm-up: each run loads it afresh.
    await quick('analytics with trends: all time', BUDGET.allTime, async () => {
      await app.user.click(screen.getByRole('radio', { name: 'Month' }));
      await waitFor(() => expect(screen.getAllByRole('group', { name: /, by day/ })).toHaveLength(30), SLOW);
      app.forget();
      return timeUntil(
        () => app.user.click(screen.getByRole('radio', { name: 'All time' })),
        () => expect(screen.getAllByRole('group', { name: /, by month/ })).toHaveLength(30),
      );
    });
  }, 120_000);

  // NFR-22 (V2.0): a 5-year habit's history (lifetime chart by month, a row per year, best
  // and worst months, records) in under 200 ms, measured with the habit page it lives on.
  it(`a habit's history renders in < ${BUDGET.history} ms`, async () => {
    const app = await openSeeded('/habits');
    await screen.findByRole('link', { name: 'Habit 1' }, SLOW);
    await quick('habit page with history', BUDGET.history, async () => {
      await app.nav('Habits');
      const link = await screen.findByRole('link', { name: 'Habit 1' }, SLOW);
      app.forget();
      return timeUntil(
        () => app.user.click(link),
        () => {
          const years = screen.getByRole('table', { name: 'Habit 1, year by year' });
          expect(within(years).getAllByRole('row').length).toBeGreaterThanOrEqual(6);
          expect(
            screen.getByRole('group', { name: /^Habit 1, whole history, by month/ }),
          ).toBeInTheDocument();
        },
      );
    });
  }, 120_000);

  // NFR-27 (V2.1): Connections' strongest list in < 500 ms for 90 days and < 1.5 s for All
  // time, and a Compare result in < 100 ms after a choice changes.
  it(`Connections: 90 days < ${BUDGET.connections} ms, All time < ${BUDGET.connectionsAll} ms, Compare < ${BUDGET.compare} ms`, async () => {
    const app = await openSeeded('/day/2026-08-13');
    await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0), SLOW);
    await app.nav('Analytics');
    await screen.findByRole('tab', { name: 'Connections' }, SLOW);
    const list = () => screen.getByRole('region', { name: 'Strongest connections' });
    const ready = () => expect(within(list()).queryByText('Looking for connections…')).toBeNull();

    await quick('connections: 90 days', BUDGET.connections, async () => {
      await app.user.click(screen.getByRole('tab', { name: 'Overview' }));
      await screen.findByRole('region', { name: 'What changed' }, SLOW);
      app.forget();
      return timeUntil(() => app.user.click(screen.getByRole('tab', { name: 'Connections' })), ready);
    });
    await quick('connections: all time', BUDGET.connectionsAll, async () => {
      await app.user.click(screen.getByRole('radio', { name: 'Year' }));
      await waitFor(ready, SLOW);
      app.forget();
      return timeUntil(() => app.user.click(screen.getByRole('radio', { name: 'All time' })), ready);
    });

    // Compare: a habit against another, then a change of timing.
    const section = screen.getByRole('region', { name: 'Compare' });
    await app.user.selectOptions(within(section).getByLabelText('When'), 'Habit 1');
    await quick('compare', BUDGET.compare, async () => {
      await app.user.selectOptions(within(section).getByLabelText('Look at'), 'Choose…');
      await within(section).findByText('Pick what to compare.', {}, SLOW);
      return timeUntil(
        () => app.user.selectOptions(within(section).getByLabelText('Look at'), 'Habit 2'),
        () => expect(within(section).getAllByRole('definition')).toHaveLength(2),
      );
    });
    const timing = () => within(section).getByLabelText('Timing');
    await quick('compare timing', BUDGET.compare, async () => {
      await app.user.selectOptions(timing(), 'Same day');
      await within(section).findByText(/^On days /, {}, SLOW);
      return timeUntil(
        () => app.user.selectOptions(timing(), 'Next day'),
        () => expect(within(section).getByText(/^The day after/)).toBeInTheDocument(),
      );
    });
  }, 120_000);

  // NFR-30 (V2.2): a goal page with its pace, chart and linked habits under 200 ms; the Goals
  // tab with the Pace column under 300 ms, on NFR-1's dataset plus 50 goals with 3 years of
  // history. Only this test adds them, so the other budgets keep measuring NFR-1's dataset.
  it(`goal pace: a goal page < ${BUDGET.goalPage} ms, the Goals tab < ${BUDGET.goalsTab} ms`, async () => {
    const app = await openSeeded('/goals', { goalsWithHistory: 50 });
    await screen.findByRole('list', { name: 'Active goals' }, SLOW);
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
    // Warm-up, then a different goal each run.
    await openGoal(1);
    await quick('goal page', BUDGET.goalPage, async (i) => {
      await app.nav('Goals');
      await screen.findByRole('list', { name: 'Active goals' }, SLOW);
      return openGoal(2 + i);
    });

    await app.nav('Analytics');
    await screen.findByRole('tab', { name: 'Goals' }, SLOW);
    await quick('Goals tab', BUDGET.goalsTab, async () => {
      await app.user.click(screen.getByRole('tab', { name: 'Overview' }));
      await screen.findByRole('region', { name: 'What changed' }, SLOW);
      app.forget();
      return timeUntil(
        () => app.user.click(screen.getByRole('tab', { name: 'Goals' })),
        () => {
          const table = screen.getByRole('table', {
            name: 'Goals with status, progress, pace and target date',
          });
          expect(
            within(table).getAllByText(/^(Behind|On track|Ahead|Reached)$/).length,
          ).toBeGreaterThanOrEqual(50);
        },
      );
    });
  }, 120_000);

  // NFR-33 (V1.2.4): the daily view with ~110 goals qualifying (NFR-1's dataset plus 50 active
  // goals linked to 2 habits each), collapsed and expanded, against NFR-1's budgets. Kept here
  // with its own seed flag so the shared defaults can't drop it.
  it(`many linked goals: day switch < ${BUDGET.day} ms and save < ${BUDGET.save} ms, collapsed and expanded`, async () => {
    const app = await openSeeded('/day/2026-08-13', { manyLinkedGoals: 50 });
    await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0), SLOW);
    await screen.findByRole('list', { name: 'Goals' }, SLOW);

    /** Day switches back one day at a time, then saves, each timed. */
    const measure = async (label: string) => {
      await quick(`many linked goals, ${label}: day switch`, BUDGET.day, () =>
        previousDay(app, () => {
          expect(screen.getByRole('checkbox', { name: /^Habit 29,/ })).toBeInTheDocument();
          expect(screen.getByRole('list', { name: 'Goals' })).toBeInTheDocument();
        }),
      );
      await quick(`many linked goals, ${label}: save`, BUDGET.save, () => toggleHabit1(app));
    };

    await measure('collapsed');
    expect(within(screen.getByRole('list', { name: 'Goals' })).getAllByRole('link')).toHaveLength(5);
    const total = Number(
      /of (\d+)\)/.exec(screen.getByRole('heading', { name: /^Goals \(/ }).textContent!)![1],
    );
    expect(total).toBeGreaterThan(50);
    await app.user.click(screen.getByRole('button', { name: `Show ${total - 5} more goals` }));
    await measure('expanded');
    expect(within(screen.getByRole('list', { name: 'Goals' })).getAllByRole('link').length).toBeGreaterThan(
      50,
    );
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
    await app.nav('Timeline');
    await waitFor(firstTwo, SLOW);

    await quick('timeline: first two years', BUDGET.timeline, async () => {
      await app.toToday();
      return timeUntil(() => app.nav('Timeline'), firstTwo);
    });
    // Each run starts from the first two years again, with the older year not loaded.
    await quick('timeline: an older year', BUDGET.timelineYear, async () => {
      await app.toToday();
      app.forget();
      await app.nav('Timeline');
      await waitFor(firstTwo, SLOW);
      return timeUntil(
        () => app.user.click(screen.getByRole('button', { name: 'Show earlier years' })),
        () => expect(years()).toHaveLength(3),
      );
    });
    const events = () => document.querySelectorAll('.timeline-kind.kind-event').length;
    const eventsBox = () => screen.getByRole('checkbox', { name: 'Events' });
    await quick('timeline: filter', BUDGET.timelineFilter, async () => {
      if (!(eventsBox() as HTMLInputElement).checked) await app.user.click(eventsBox());
      await waitFor(() => expect(events()).toBeGreaterThan(0), SLOW);
      return timeUntil(
        () => app.user.click(eventsBox()),
        () => expect(events()).toBe(0),
      );
    });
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
      const tab = (name: string) => app.user.click(screen.getByRole('tab', { name }));
      // From the Overview tab, with the other tabs' data not loaded.
      const fromOverview = async () => {
        await tab('Overview');
        await waitFor(overviewReady, SLOW);
        app.forget();
      };
      // Warm-up visit: first render of the Money code paths.
      await app.nav(/^Money/);
      await waitFor(overviewReady, SLOW);

      await quick('money: overview', BUDGET.money, async () => {
        await app.toToday();
        return timeUntil(() => app.nav(/^Money/), overviewReady);
      });
      await quick('money: months', BUDGET.money, async () => {
        await fromOverview();
        return timeUntil(
          () => tab('Months'),
          () => {
            expect(
              screen
                .getByRole('table', { name: 'Income and expenses by month' })
                .querySelectorAll('tbody tr'),
            ).toHaveLength(12);
            expect(
              screen.getByRole('list', { name: 'Expenses by category' }).children.length,
            ).toBeGreaterThan(5);
          },
        );
      });
      const rows = () => screen.queryAllByRole('button', { name: /, [−+]?\$[\d,]+\.\d\d$/ }).length;
      const all100 = () => {
        expect(rows()).toBe(100);
        expect(screen.getByText(/^Showing 100 of /)).toBeInTheDocument();
      };
      await quick('money: transactions', BUDGET.money, async () => {
        await fromOverview();
        return timeUntil(() => tab('Transactions'), all100);
      });
      const transfers = () => screen.queryAllByRole('button', { name: /^\w+ \d+, Transfer, / }).length;
      await quick('money: filter', BUDGET.moneyFilter, async () => {
        await app.user.selectOptions(screen.getByLabelText('Type'), 'All');
        await waitFor(() => {
          all100();
          expect(transfers()).toBeLessThan(100);
        }, SLOW);
        const before = screen.getByText(/^Showing 100 of /).textContent;
        app.forget();
        return timeUntil(
          () => app.user.selectOptions(screen.getByLabelText('Type'), 'Transfers'),
          () => {
            expect(screen.getByText(/^Showing 100 of /).textContent).not.toBe(before);
            expect(transfers()).toBe(100);
          },
        );
      });

      // A save: from Save until the Overview's balances and month show it.
      await tab('Overview');
      await waitFor(overviewReady, SLOW);
      const cell = () => screen.getAllByRole('row')[1]!.querySelectorAll('td')[2]!.textContent;
      await quick('money: save', BUDGET.moneySave, async () => {
        const balance = cell();
        await app.user.click(screen.getByRole('button', { name: '+ Add transaction' }));
        const dialog = screen.getByRole('dialog');
        await app.user.click(within(dialog).getByRole('radio', { name: 'Expense' }));
        await app.user.type(within(dialog).getByLabelText('Amount'), '12.34');
        await app.user.selectOptions(within(dialog).getByLabelText('Account'), 'Account 1');
        return timeUntil(
          () => app.user.click(within(dialog).getByRole('button', { name: 'Save' })),
          () => {
            expect(screen.queryByRole('dialog')).toBeNull();
            expect(cell()).not.toBe(balance);
          },
        );
      });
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
      await app.nav(/^Money/);
      await waitFor(overviewReady, SLOW);
      await app.user.click(screen.getByRole('tab', { name: 'Budgets' }));
      await waitFor(tabReady('August 2026'), SLOW);

      await quick('budgets: overview', BUDGET.budgets, async () => {
        await app.toToday();
        return timeUntil(() => app.nav(/^Money/), overviewReady);
      });
      await quick('budgets: tab', BUDGET.budgets, async () => {
        await app.user.click(screen.getByRole('tab', { name: 'Overview' }));
        await waitFor(overviewReady, SLOW);
        return timeUntil(
          () => app.user.click(screen.getByRole('tab', { name: 'Budgets' })),
          tabReady('August 2026'),
        );
      });
      // Each run goes back one more month, so each is a month not loaded before.
      await quick('budgets: month', BUDGET.budgetMonth, (i) =>
        timeUntil(
          () => app.user.click(screen.getByRole('button', { name: 'Previous month' })),
          tabReady(monthBefore(i).name),
        ),
      );
      while (!screen.queryByRole('list', { name: 'Budgets for August 2026' })) {
        await app.user.click(screen.getByRole('button', { name: 'Next month' }));
        await screen.findByRole('list', { name: /^Budgets for / }, SLOW);
      }
      await waitFor(tabReady('August 2026'), SLOW);

      // A save: from Save until the total budget's row shows it.
      const total = () => screen.getByRole('button', { name: /^Total budget: / }).getAttribute('aria-label');
      await quick('budgets: save', BUDGET.budgetSave, async () => {
        const before = total();
        await app.user.click(screen.getByRole('button', { name: '+ Add transaction' }));
        const dialog = screen.getByRole('dialog');
        await app.user.click(within(dialog).getByRole('radio', { name: 'Expense' }));
        await app.user.type(within(dialog).getByLabelText('Amount'), '12.34');
        await app.user.selectOptions(within(dialog).getByLabelText('Account'), 'Account 1');
        return timeUntil(
          () => app.user.click(within(dialog).getByRole('button', { name: 'Save' })),
          () => {
            expect(screen.queryByRole('dialog')).toBeNull();
            expect(total()).not.toBe(before);
          },
        );
      });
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
      await app.nav(/^Money/);
      await app.user.click(await screen.findByRole('tab', { name: 'Net worth' }, SLOW));
      await app.user.click(await screen.findByRole('radio', { name: 'All time' }, SLOW));
      await waitFor(tabReady, SLOW);

      // Money opens on the Overview; then the tab and All time.
      await quick('net worth: tab', BUDGET.netWorth, async () => {
        await app.toToday();
        await app.nav(/^Money/);
        await screen.findByRole('tab', { name: 'Net worth' }, SLOW);
        return timeUntil(async () => {
          await app.user.click(screen.getByRole('tab', { name: 'Net worth' }));
          await app.user.click(screen.getByRole('radio', { name: 'All time' }));
        }, tabReady);
      });

      // Pay more on a loan: from the last key until the live region shows the new estimate.
      await app.user.click(
        within(screen.getByRole('region', { name: 'Paying off' })).getByRole('link', { name: 'Loan 3' }),
      );
      const more = await screen.findByLabelText('Pay more each month', {}, SLOW);
      const live = () => document.querySelector('.payoff-more')!.textContent;
      // The debounce (150 ms) is a wait for typing to stop, not work; the update itself is measured.
      await quick('net worth: pay more (+150 ms debounce)', BUDGET.payoff, async () => {
        await app.user.clear(more);
        await waitFor(() => expect(live()).toBe(''), SLOW);
        await app.user.type(more, '10');
        await waitFor(() => expect(live()).toMatch(/sooner/), SLOW);
        const before = live();
        const ms = await timeUntil(
          () => app.user.type(more, '0'),
          () => expect(live()).not.toBe(before),
        );
        return ms - 150;
      });

      // A savings goal's page, pace included.
      await app.nav(/^Goals/);
      await screen.findByRole('link', { name: 'Savings goal 3' }, SLOW);
      const goalReady = () => {
        expect(screen.getByRole('heading', { level: 1, name: 'Savings goal 3' })).toBeInTheDocument();
        expect(screen.getByRole('region', { name: 'Pace' }).querySelector('.chart-frame')).not.toBeNull();
      };
      await app.user.click(screen.getByRole('link', { name: 'Savings goal 3' }));
      await waitFor(goalReady, SLOW);
      await quick("net worth: a savings goal's page", BUDGET.savingsGoalPage, async () => {
        await app.nav(/^Goals/);
        await screen.findByRole('link', { name: 'Savings goal 3' }, SLOW);
        return timeUntil(
          () => app.user.click(screen.getByRole('link', { name: 'Savings goal 3' })),
          goalReady,
        );
      });
    } finally {
      vi.useRealTimers();
    }
  }, 120_000);
});
