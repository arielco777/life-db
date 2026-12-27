import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setup } from './helpers';
import { fillWithSampleData, isNotebookEmpty, JOURNAL } from '@/dev/sampleData';

const root = join(__dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const json = (path: string) => JSON.parse(read(path));

describe('the test copy (DIST-7)', () => {
  it('has its own identity, and otherwise the same window and settings', () => {
    const real = json('src-tauri/tauri.conf.json');
    const test = json('src-tauri/tauri.test.conf.json');
    expect(real.identifier).toBe('com.lifedb.app');
    expect(test.identifier).toBe('com.lifedb.app.dev');
    // The merge replaces the whole windows list, so everything but the title is repeated.
    expect(test.app.windows).toEqual([{ ...real.app.windows[0], title: 'Life DB (test copy)' }]);
    // The CSP comes from the real config.
    expect(test.app.security).toBeUndefined();
    expect(test.bundle).toEqual({ createUpdaterArtifacts: false });
  });

  it('is what the development scripts start, and never what a release builds', () => {
    const { scripts } = json('package.json');
    for (const name of ['tauri:test', 'tauri:test:build'])
      expect(scripts[name]).toContain('--config src-tauri/tauri.test.conf.json');
    for (const file of readdirSync(join(root, '.github/workflows')))
      expect(read(`.github/workflows/${file}`)).not.toMatch(/tauri\.test\.conf|tauri:test/);
  });
});

describe('made-up data (DIST-7)', () => {
  const today = '2026-08-14';
  const testCopy = { isTestCopy: async () => true };

  it('fills an empty notebook with about a year, and nothing in the future', async () => {
    const { repos } = await setup();
    expect(await isNotebookEmpty(repos)).toBe(true);
    await fillWithSampleData(repos, testCopy, today);
    expect(await isNotebookEmpty(repos)).toBe(false);

    const entries = await repos.entries.forRange({ from: '2000-01-01', to: '2100-01-01' });
    expect(entries.length).toBeGreaterThan(1200);
    expect(entries[0]!.date.slice(0, 7)).toBe('2025-08');
    expect(entries.at(-1)!.date <= today).toBe(true);

    expect(new Set(JOURNAL.map(([title]) => title)).size).toBe(60);
    const { entries: journal } = await repos.journal.list({}, { limit: 100 });
    expect(journal).toHaveLength(60);
    expect(journal[0]!.entryDate).toBe(today);

    const goals = await repos.goals.list();
    expect(goals.map((g) => g.progressMode)).toEqual(['milestones', 'numeric', 'account']);
    const accounts = await repos.accounts.list();
    expect(accounts.map((a) => a.name)).toEqual(['Checking', 'Savings']);
    const balances = await repos.accounts.balances();
    for (const a of accounts) expect(balances.get(a.id)).toBeGreaterThan(0);
    const months = await repos.transactions.monthTotals('2000-01', '2100-01');
    expect(months).toHaveLength(6);
    const { rows } = await repos.transactions.list({}, { limit: 1, offset: 0 });
    expect(rows[0]!.date <= today).toBe(true);
  }, 30_000);

  it('works on the last day of a month and in January', async () => {
    for (const date of ['2026-08-31', '2027-01-01']) {
      const { repos } = await setup(`${date}T12:00:00`);
      await fillWithSampleData(repos, testCopy, date);
      expect(await repos.goals.list()).toHaveLength(3);
    }
  }, 60_000);

  it('refuses in the real app, and when there is anything already', async () => {
    const { repos } = await setup();
    await expect(fillWithSampleData(repos, { isTestCopy: async () => false }, today)).rejects.toThrow(
      'Made-up data is only for the test copy.',
    );
    expect(await isNotebookEmpty(repos)).toBe(true);
    await repos.tags.getOrCreate('mine');
    await expect(fillWithSampleData(repos, testCopy, today)).rejects.toThrow('already has data');
    expect(await repos.habits.list()).toEqual([]);
  });
});
