import { seedLargeDataset, seedMoney } from './fixtures/seed';
import { setup } from './helpers';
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

/**
 * Data-layer share of the NFR-1 budgets on 5y × 30 habits + 3k journal entries.
 * UI rendering adds on top of this, so the data layer must stay well below the budgets.
 */
describe('performance on a multi-year dataset (NFR-1)', () => {
  it('month, day and journal queries stay fast', async () => {
    const { repos, driver } = await setup('2026-08-31T12:00:00');
    const seeded = await seedLargeDataset(driver);
    expect(seeded.entries).toBeGreaterThan(30_000);

    const time = async (fn: () => Promise<unknown>) => {
      const t0 = performance.now();
      await fn();
      return performance.now() - t0;
    };
    const aug = { from: '2026-08-01', to: '2026-08-31' };

    const month = await time(async () => {
      const habits = await repos.habits.activeOn(aug);
      await repos.entries.forRange(
        aug,
        habits.map((h) => h.id),
      );
    });
    // The daily view's queries (useDay): habits for the date, entries for its week + month
    // window (dayWindow), and its journal entries, issued in parallel.
    const day = await time(() =>
      Promise.all([
        repos.habits.activeOn({ from: '2026-08-14', to: '2026-08-14' }),
        repos.entries.forRange(dayWindow('2026-08-14', 'mon')),
        repos.journal.forDate('2026-08-14'),
      ]),
    );
    const journal = await time(() => repos.journal.list({}, { limit: 50 }));

    // Search (SRCH-5): a common word, a prefix while typing, and a filtered search.
    const word = await time(() => repos.search.search('walk'));
    const prefix = await time(() => repos.search.search('wa'));
    const filtered = await time(() =>
      repos.search.search('walk', { types: ['journal_entry'], from: '2026-01-01', to: '2026-08-31' }),
    );
    // Browsing without text (SRCH-9, NFR-25): by one category, and by a one-year range.
    const [category] = await repos.categories.list();
    const byCategory = await time(() => repos.search.search('', { categoryId: category!.id }, 20));
    const byYear = await time(() => repos.search.search('', { from: '2025-09-01', to: '2026-08-31' }, 20));

    expect(month).toBeLessThan(100);
    expect(day).toBeLessThan(75);
    expect(journal).toBeLessThan(75);
    // NFR-1 allows 300 ms for results; the data layer keeps well under it.
    expect(word).toBeLessThan(150);
    expect(prefix).toBeLessThan(150);
    expect(filtered).toBeLessThan(150);
    expect(byCategory).toBeLessThan(150);
    expect(byYear).toBeLessThan(150);
  }, 60_000);

  // NFR-12 (V1.5): each export of the whole dataset in under 5 s, building the file's text.
  // Writing it is Rust's job and adds little.
  it('exports the whole dataset within NFR-12', async () => {
    const { repos, driver } = await setup('2026-08-31T12:00:00');
    await seedLargeDataset(driver);
    const timed = async <T>(fn: () => Promise<T>) => {
      const t0 = performance.now();
      const out = await fn();
      return [performance.now() - t0, out] as const;
    };
    const [json, text] = await timed(() => buildJsonExport(repos, '1.1.5'));
    const [csv, sheet] = await timed(() =>
      buildHabitCsv(repos, { layout: 'long', includeArchived: true, dates: {} }),
    );
    const [wide] = await timed(() =>
      buildHabitCsv(repos, { layout: 'wide', includeArchived: true, dates: {} }),
    );
    const [md, files] = await timed(() => buildJournalFiles(repos, {}));
    console.info(
      `export: JSON ${json.toFixed(0)} ms (${(text.length / 1e6).toFixed(1)} MB), ` +
        `CSV ${csv.toFixed(0)} ms (${sheet.entries} entries), wide ${wide.toFixed(0)} ms, ` +
        `Markdown ${md.toFixed(0)} ms (${files.length} files)`,
    );
    expect(sheet.entries).toBeGreaterThan(30_000);
    expect(files).toHaveLength(3000);
    for (const ms of [json, csv, wide, md]) expect(ms).toBeLessThan(5000);
  }, 60_000);

  // NFR-13 (V1.5): reading and previewing an export of the dataset in under 5 s; replacing
  // with it, or merging it into a different multi-year dataset, in under 10 s each.
  it('imports the whole dataset within NFR-13', async () => {
    const a = await setup('2026-08-31T12:00:00');
    await seedLargeDataset(a.driver);
    const text = await buildJsonExport(a.repos, '1.1.5');
    const timed = async <T>(fn: () => Promise<T> | T) => {
      const t0 = performance.now();
      const out = await fn();
      return [performance.now() - t0, out] as const;
    };

    const b = await setup('2026-08-31T12:00:00');
    const [preview, plan] = await timed(() => b.repos.transfer.plan(parseExport(text), 'replace'));
    const [replace] = await timed(() => b.repos.transfer.apply(plan));
    expect((await b.repos.search.search('walk')).hits.length).toBeGreaterThan(0);

    // A second, different dataset (other IDs, same tag and category names) to merge into.
    const c = await setup('2026-08-31T12:00:00');
    await seedLargeDataset(c.driver, { seed: 7 });
    const [mergePreview, mergePlan] = await timed(() => c.repos.transfer.plan(parseExport(text), 'merge'));
    const [merge] = await timed(() => c.repos.transfer.apply(mergePlan));
    console.info(
      `import: preview ${preview.toFixed(0)} ms, replace ${replace.toFixed(0)} ms, ` +
        `merge preview ${mergePreview.toFixed(0)} ms, merge ${merge.toFixed(0)} ms ` +
        `(${mergePlan.counts.habitEntries.add} entries added, ${mergePlan.combined.tags} tags combined)`,
    );
    expect(mergePlan.counts.habitEntries.add).toBeGreaterThan(30_000);
    expect(preview).toBeLessThan(5000);
    expect(mergePreview).toBeLessThan(5000);
    expect(replace).toBeLessThan(10_000);
    expect(merge).toBeLessThan(10_000);
  }, 120_000);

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
    const time = async <T>(fn: () => Promise<T> | T) => {
      const t0 = performance.now();
      const out = await fn();
      return [performance.now() - t0, out] as const;
    };
    const [page] = await time(() =>
      Promise.all([repos.duties.list(), repos.duties.checks(addDays(today, -8), addDays(today, 6))]),
    );
    const [year, yearStats] = await time(async () => {
      const checks = await repos.duties.checks('2024-09-01', today);
      return dutyStats(duties, checks, { from: '2025-09-01', to: today }, today);
    });
    const [all] = await time(async () =>
      dutyStats(duties, await repos.duties.checks(from, today), { from, to: today }, today),
    );
    console.info(
      `duties: page ${page.toFixed(0)} ms, analytics year ${year.toFixed(0)} ms, 5 years ${all.toFixed(0)} ms (${rows.length} checks)`,
    );
    expect(rows.length).toBeGreaterThan(25_000);
    expect(yearStats.total.occurrences).toBeGreaterThan(360);
    // Shared CI runners are slower and noisier (as in screens.perf.test.tsx).
    const slack = process.env.CI ? 2 : 1;
    for (const ms of [page, year, all]) expect(ms).toBeLessThan(200 * slack);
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
      const t0 = performance.now();
      const lead = { from: addDays(range.from, -1), to: range.to };
      const [entries, events, tagDays] = await Promise.all([
        repos.entries.forRange(lead),
        repos.events.overlapping(lead),
        repos.journal.tagDays(lead),
      ]);
      const list = strongestConnections({ habits, values: valuesByHabit(entries), events, tagDays }, range);
      return { ms: performance.now() - t0, list, events: new Set(events.map((e) => e.name)).size };
    };
    const recent = await run({ from: '2026-06-03', to: '2026-08-31' });
    const all = await run({ from: first, to: '2026-08-31' });
    console.info(
      `connections: 90 days ${recent.ms.toFixed(0)} ms (${recent.events} event names), ` +
        `all time ${all.ms.toFixed(0)} ms (${all.events} event names, ${all.list.length} found)`,
    );
    expect(recent.ms).toBeLessThan(300);
    expect(all.ms).toBeLessThan(1000);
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
    const ms: Record<string, number> = {};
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
      const t0 = performance.now();
      const facts = await buildFacts(companion, q, ctx);
      ms[type] = performance.now() - t0;
      expect(facts.length).toBeGreaterThan(0);
    }
    console.info(
      `facts: ${Object.entries(ms)
        .map(([k, v]) => `${k} ${v.toFixed(0)} ms`)
        .join(', ')}`,
    );
    for (const v of Object.values(ms)) expect(v).toBeLessThan(500);
  }, 120_000);
});
