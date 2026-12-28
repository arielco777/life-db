import { seedLargeDataset, seedMoney } from './fixtures/seed';
import { setup } from './helpers';
import { expectQuick, timeOf } from './timing';
import { dayWindow } from '@/features/day/rowStatus';
import { buildHabitCsv, buildJournalFiles, buildJsonExport } from '@/features/transfer/build';
import { parseExport } from '@/domain/importFile';
import { addDays, eachDay, weekdayOf } from '@/domain/services/dates';
import { strongestConnections } from '@/domain/services/connections';
import { dutyStats } from '@/domain/services/duties';
import { valuesByHabit } from '@/domain/services/targets';
import { WEEKDAYS } from '@/domain/types';
import { buildFacts, companionRepositories } from '@/domain/services/ai/facts';
import { resolvePeriod } from '@/domain/services/ai/resolve';
import { companionTagDays } from '@/features/ask/companionJournal';
import { normalize, topK, type Match } from '@/domain/services/ai/vectors';

/** Shared CI runners are slower and noisier (as in screens.perf.test.tsx). */
const SLACK = process.env.CI ? 2 : 1;

/**
 * Data-layer share of the NFR-1 budgets on 5y × 30 habits + 3k journal entries.
 * UI rendering adds on top of this, so the data layer must stay well below the budgets.
 * Every step is judged by the median of three runs, with one retry (NFR-58, tests/timing.ts).
 */
describe('performance on a multi-year dataset (NFR-1)', () => {
  it('month, day and journal queries stay fast', async () => {
    const { repos, driver } = await setup('2026-08-31T12:00:00');
    const seeded = await seedLargeDataset(driver);
    expect(seeded.entries).toBeGreaterThan(30_000);

    const aug = { from: '2026-08-01', to: '2026-08-31' };
    const [category] = await repos.categories.list();
    const steps: [string, number, () => Promise<unknown>][] = [
      [
        'month query',
        100,
        async () => {
          const habits = await repos.habits.activeOn(aug);
          await repos.entries.forRange(
            aug,
            habits.map((h) => h.id),
          );
        },
      ],
      // The daily view's queries (useDay): habits for the date, entries for its week + month
      // window (dayWindow), and its journal entries, issued in parallel.
      [
        'day queries',
        75,
        () =>
          Promise.all([
            repos.habits.activeOn({ from: '2026-08-14', to: '2026-08-14' }),
            repos.entries.forRange(dayWindow('2026-08-14', 'mon')),
            repos.journal.forDate('2026-08-14'),
          ]),
      ],
      ['journal list', 75, () => repos.journal.list({}, { limit: 50 })],
      // Search (SRCH-5): a common word, a prefix while typing, and a filtered search. NFR-1
      // allows 300 ms for results; the data layer keeps well under it.
      ['search: a word', 150, () => repos.search.search('walk')],
      ['search: a prefix', 150, () => repos.search.search('wa')],
      [
        'search: filtered',
        150,
        () => repos.search.search('walk', { types: ['journal_entry'], from: '2026-01-01', to: '2026-08-31' }),
      ],
      // Browsing without text (SRCH-9, NFR-25): by one category, and by a one-year range.
      ['browse: a category', 150, () => repos.search.search('', { categoryId: category!.id }, 20)],
      ['browse: a year', 150, () => repos.search.search('', { from: '2025-09-01', to: '2026-08-31' }, 20)],
    ];
    for (const [label, limit, fn] of steps) await expectQuick(label, limit, () => timeOf(fn));
  }, 60_000);

  // NFR-12 (V1.5): each export of the whole dataset in under 5 s, building the file's text.
  // Writing it is Rust's job and adds little.
  it('exports the whole dataset within NFR-12', async () => {
    const { repos, driver } = await setup('2026-08-31T12:00:00');
    await seedLargeDataset(driver);
    let text = '';
    let entries = 0;
    let files = 0;
    await expectQuick('export: JSON', 5000, () =>
      timeOf(async () => {
        text = await buildJsonExport(repos, '1.1.5');
      }),
    );
    await expectQuick('export: CSV', 5000, () =>
      timeOf(async () => {
        entries = (await buildHabitCsv(repos, { layout: 'long', includeArchived: true, dates: {} })).entries;
      }),
    );
    await expectQuick('export: wide CSV', 5000, () =>
      timeOf(() => buildHabitCsv(repos, { layout: 'wide', includeArchived: true, dates: {} })),
    );
    await expectQuick('export: Markdown', 5000, () =>
      timeOf(async () => {
        files = (await buildJournalFiles(repos, {})).length;
      }),
    );
    console.info(
      `export: JSON ${(text.length / 1e6).toFixed(1)} MB, CSV ${entries} entries, ${files} journal files`,
    );
    expect(entries).toBeGreaterThan(30_000);
    expect(files).toBe(3000);
  }, 60_000);

  // NFR-13 (V1.5): reading and previewing an export of the dataset in under 5 s; replacing
  // with it, or merging it into a different multi-year dataset, in under 10 s each.
  it('imports the whole dataset within NFR-13', async () => {
    const a = await setup('2026-08-31T12:00:00');
    await seedLargeDataset(a.driver);
    const text = await buildJsonExport(a.repos, '1.1.5');
    const fresh = () => setup('2026-08-31T12:00:00');
    // A second, different dataset (other IDs, same tag and category names) to merge into.
    const other = async () => {
      const c = await fresh();
      await seedLargeDataset(c.driver, { seed: 7 });
      return c;
    };

    const b = await fresh();
    await expectQuick('import: preview', 5000, () =>
      timeOf(() => b.repos.transfer.plan(parseExport(text), 'replace')),
    );
    // Replacing and merging change the database, so each run gets its own.
    let replaced = b;
    await expectQuick('import: replace', 10_000, async () => {
      replaced = await fresh();
      const plan = await replaced.repos.transfer.plan(parseExport(text), 'replace');
      return timeOf(() => replaced.repos.transfer.apply(plan));
    });
    expect((await replaced.repos.search.search('walk')).hits.length).toBeGreaterThan(0);

    const c = await other();
    const mergePlan = await c.repos.transfer.plan(parseExport(text), 'merge');
    await expectQuick('import: merge preview', 5000, () =>
      timeOf(() => c.repos.transfer.plan(parseExport(text), 'merge')),
    );
    await expectQuick('import: merge', 10_000, async () => {
      const d = await other();
      const plan = await d.repos.transfer.plan(parseExport(text), 'merge');
      return timeOf(() => d.repos.transfer.apply(plan));
    });
    console.info(
      `import: ${mergePlan.counts.habitEntries.add} entries added, ${mergePlan.combined.tags} tags combined`,
    );
    expect(mergePlan.counts.habitEntries.add).toBeGreaterThan(30_000);
  }, 300_000);

  // NFR-17 (V1.6): with 7 duty days × 20 duties and 5 years of checks, the data behind the
  // Duties page and the analytics section (a year, and the whole history) in under 200 ms.
  it('duties stay quick with 7 × 20 duties and 5 years of checks', async () => {
    const { repos, driver } = await setup('2026-08-31T12:00:00');
    const today = '2026-08-31';
    const from = '2021-09-01';
    for (const w of WEEKDAYS)
      await repos.duties.saveDay(
        w,
        Array.from({ length: 20 }, (_, i) => ({ title: `${w} duty ${i + 1}` })),
        from,
      );
    const duties = await repos.duties.list();
    // Four in five duties done: about 29,000 checks, inserted directly for speed.
    const rows: string[] = [];
    let n = 0;
    for (const date of eachDay({ from, to: today })) {
      for (const d of duties.filter((x) => x.weekday === weekdayOf(date))) {
        if (++n % 5 === 0) continue;
        rows.push(
          `('c${n}', '${d.id}', '${date}', '${date}', '${date}T10:00:00.000Z', '${date}T10:00:00.000Z')`,
        );
      }
    }
    for (let i = 0; i < rows.length; i += 500)
      await driver.execute(
        `INSERT INTO duty_checks (id, duty_id, date, checked_on, created_at, updated_at) VALUES ${rows.slice(i, i + 500).join(', ')}`,
      );
    expect(rows.length).toBeGreaterThan(25_000);
    await expectQuick('duties: page', 200 * SLACK, () =>
      timeOf(() =>
        Promise.all([repos.duties.list(), repos.duties.checks(addDays(today, -8), addDays(today, 6))]),
      ),
    );
    await expectQuick('duties: analytics year', 200 * SLACK, () =>
      timeOf(async () => {
        const checks = await repos.duties.checks('2024-09-01', today);
        const stats = dutyStats(duties, checks, { from: '2025-09-01', to: today }, today);
        expect(stats.total.occurrences).toBeGreaterThan(360);
      }),
    );
    await expectQuick(`duties: 5 years (${rows.length} checks)`, 200 * SLACK, () =>
      timeOf(async () =>
        dutyStats(duties, await repos.duties.checks(from, today), { from, to: today }, today),
      ),
    );
  }, 60_000);
});

// NFR-27 (V2.1): the connections engine's share of the Connections tab budgets (500 ms for
// 90 days, 1.5 s for All time). The UI renders five sentences on top, so most of the budget
// is the computation.
describe('connections engine on the multi-year dataset (NFR-27)', () => {
  it('finds the strongest connections for 90 days and for all time', async () => {
    const { repos, driver } = await setup('2026-08-31T12:00:00');
    await seedLargeDataset(driver);
    const habits = await repos.habits.list({ includeArchived: true });
    const first = habits.reduce((m, h) => (h.startDate < m ? h.startDate : m), '9999-12-31');

    const run = async (range: { from: string; to: string }) => {
      const lead = { from: addDays(range.from, -1), to: range.to };
      const [entries, events, tagDays] = await Promise.all([
        repos.entries.forRange(lead),
        repos.events.overlapping(lead),
        repos.journal.tagDays(lead),
      ]);
      return strongestConnections({ habits, values: valuesByHabit(entries), events, tagDays }, range);
    };
    await expectQuick('connections: 90 days', 300, () =>
      timeOf(() => run({ from: '2026-06-03', to: '2026-08-31' })),
    );
    await expectQuick('connections: all time', 1000, () =>
      timeOf(() => run({ from: first, to: '2026-08-31' })),
    );
  }, 120_000);
});

// NFR-50: a question's facts in under 500 ms on the NFR-1 dataset with Money (NFR-38),
// routing aside. Each question type at its default period, the heaviest a question gets.
describe('companion facts on the multi-year dataset with Money (NFR-50)', () => {
  it('builds every question type’s facts in under 500 ms', async () => {
    const { repos, driver } = await setup('2026-08-31T12:00:00');
    await seedLargeDataset(driver);
    await seedMoney(driver, { endDate: '2026-08-31' });
    const companion = companionRepositories(repos);
    const today = '2026-08-31';
    const ctx = {
      today,
      weekStart: 'mon' as const,
      dayStartHour: 4,
      tagDays: companionTagDays(repos, { 'ai.journal_access': true }),
    };
    const habits = await repos.habits.list();
    for (const type of ['habit', 'what_changed', 'connections', 'goals', 'money', 'period'] as const) {
      const q = {
        type,
        habitIds: type === 'habit' || type === 'connections' ? [habits[0]!.id] : [],
        goalIds: [],
        categoryIds: [],
        accountIds: [],
        period: resolvePeriod(undefined, type, today),
        words: [],
      };
      await expectQuick(`facts: ${type}`, 500, () =>
        timeOf(async () => expect((await buildFacts(companion, q, ctx)).length).toBeGreaterThan(0)),
      );
    }
  }, 120_000);
});

// NFR-55 (V1.4.1): comparing a query with the whole index in under 50 ms: 6,000 chunks of
// 1,024 dimensions (3,000 entries, two chunks each), best chunk per entry, 20 candidates.
describe('search by meaning over a full index (NFR-55)', () => {
  it('finds the closest entries in 6,000 × 1,024 vectors in under 50 ms', async () => {
    const dims = 1024;
    const rows = 6000;
    let seed = 1;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    const index = new Float32Array(rows * dims);
    for (let r = 0; r < rows; r++) {
      const row = index.subarray(r * dims, (r + 1) * dims);
      row.set(normalize(Float32Array.from({ length: dims }, random)));
    }
    const groups = Int32Array.from({ length: rows }, (_, r) => r >> 1);
    const query = normalize(Float32Array.from({ length: dims }, random));
    let found: Match[] = [];
    await expectQuick('meaning search: top 20 of 6,000 × 1,024', 50, () =>
      timeOf(() => {
        found = topK(query, index, dims, 20, { groups });
      }),
    );
    expect(found).toHaveLength(20);
    expect(new Set(found.map((m) => groups[m.row])).size).toBe(20);
  });
});
