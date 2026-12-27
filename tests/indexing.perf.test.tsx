// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { fakePlatform } from './fakePlatform';
import { seedLargeDataset } from './fixtures/seed';
import { renderWithApp } from './render';
import { expectQuick } from './timing';
import { App } from '@/app/App';
import { SEARCH_DEBOUNCE_MS } from '@/features/search/hooks';

/**
 * NFR-56 (V1.4.1, task 78.4): with the search index being built in the background over the
 * large dataset (3,000 journal entries), typing in the journal editor and opening pages stay
 * within their NFR-1 limits. The real indexer runs with its real pacing (batches of 8, 250 ms
 * apart); the fake search model answers after a delay, as Ollama would. Ollama works in its
 * own process, so what's measured is the app's share: reading, chunking and hashing entries,
 * writing chunks, and keeping the index in memory.
 */
const BUDGET = { month: 200, day: 150, keystroke: 50, search: 300 };
/** As in screens.perf.test.tsx: CI runners are slower and noisier than a desktop. */
const SLACK = process.env.CI ? 2 : 1;
const SLOW = { timeout: 10_000 };
const MODEL = 'mxbai-embed-large:latest';
/** How long the fake search model takes per request. */
const EMBED_MS = 40;

const quick = (label: string, budget: number, run: (i: number) => Promise<number>) =>
  expectQuick(label, budget * SLACK, run);

async function timeUntil(action: () => unknown, done: () => void) {
  const t0 = performance.now();
  await action();
  await waitFor(done, { ...SLOW, interval: 5 });
  return performance.now() - t0;
}

const monthBefore = (back: number) => {
  const d = new Date(2026, 7 - back, 1);
  return {
    name: d.toLocaleString('en-US', { month: 'long', year: 'numeric' }),
    days: new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(),
  };
};

describe('indexing stays out of the way (NFR-56, task 78.4)', () => {
  it('typing and opening pages stay within NFR-1 while the index is built', async () => {
    const platform = fakePlatform();
    platform.aiStatus = {
      running: true,
      models: [
        { name: MODEL, sizeBytes: 669e6, kind: 'embedding', digest: 'd1' },
        { name: 'qwen2.5:7b', sizeBytes: 4.7e9, kind: 'chat', digest: 'q1' },
      ],
    };
    const embed = platform.ai.embed.getMockImplementation()!;
    platform.ai.embed.mockImplementation(async (...args) => {
      await new Promise((r) => setTimeout(r, EMBED_MS));
      return embed(...args);
    });
    const app = await renderWithApp(
      async ({ repos, driver }) => {
        await seedLargeDataset(driver);
        for (const [k, v] of Object.entries({
          'onboarding.completed': true,
          'ai.enabled': true,
          'ai.model': 'qwen2.5:7b',
          'ai.journal_access': true,
          'ai.embed_model': MODEL,
        }))
          await repos.settings.set(k as never, v as never);
        return <App />;
      },
      { route: '/month/2026-08', platform, startIndexer: true },
    );
    const nav = (name: string | RegExp) => app.user.click(screen.getByRole('link', { name }));
    await screen.findByRole('grid', {}, SLOW);
    // Indexing has begun, and has far to go.
    await waitFor(() => expect(app.indexer.getSnapshot()).toMatchObject({ state: 'indexing' }), SLOW);
    const startedAt = app.indexer.getSnapshot().ready;
    expect(app.indexer.getSnapshot().total).toBeGreaterThanOrEqual(3000);

    // Month switch: each run goes back one more month.
    await app.user.click(screen.getByRole('link', { name: 'Previous month' }));
    await screen.findByRole('heading', { name: 'July 2026' }, SLOW);
    await quick('month switch while indexing', BUDGET.month, (i) => {
      const { name, days } = monthBefore(i + 2);
      return timeUntil(
        () => app.user.click(screen.getByRole('link', { name: 'Previous month' })),
        () => {
          expect(screen.getByRole('heading', { name })).toBeInTheDocument();
          expect(screen.getAllByRole('row')).toHaveLength(days + 2);
        },
      );
    });

    // Daily view: back one day at a time.
    await nav('Today');
    await screen.findByRole('link', { name: 'Previous day' }, SLOW);
    await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0), SLOW);
    const dayHeading = () => screen.getByRole('heading', { level: 1 }).textContent;
    await quick('day switch while indexing', BUDGET.day, () => {
      const before = dayHeading();
      return timeUntil(
        () => app.user.click(screen.getByRole('link', { name: 'Previous day' })),
        () => {
          expect(dayHeading()).not.toBe(before);
          expect(screen.getByRole('checkbox', { name: /^Habit 29,/ })).toBeInTheDocument();
        },
      );
    });

    // Typing in the journal editor: from a key until the text shows it.
    await nav(/^Journal/);
    await app.user.click(await screen.findByRole('link', { name: /New entry/ }, SLOW));
    const entry = await screen.findByRole('textbox', { name: 'Entry' }, SLOW);
    await app.user.click(entry);
    await app.user.type(entry, 'Warming up ');
    await quick('keystroke while indexing', BUDGET.keystroke, (i) => {
      const before = (entry as HTMLTextAreaElement).value;
      const key = 'abcdefghij'[i % 10]!;
      return timeUntil(
        () => app.user.type(entry, key),
        () => expect((entry as HTMLTextAreaElement).value).toBe(before + key),
      );
    });

    // Search: from the typing pause until the word results show (Similar in meaning is on).
    const box = screen.getByRole('combobox', { name: 'Search' });
    const listbox = screen.getByRole('listbox', { name: 'Search results', hidden: true });
    const journal = () => within(listbox).queryByRole('group', { name: /^Journal/ });
    await quick('search while indexing', BUDGET.search + SEARCH_DEBOUNCE_MS, async () => {
      await app.user.clear(box);
      await new Promise((r) => setTimeout(r, SEARCH_DEBOUNCE_MS + 50));
      // A first search each time: nothing cached from the run before.
      app.queryClient.removeQueries({ type: 'inactive' });
      await app.user.type(box, 'walk');
      const typed = performance.now();
      await waitFor(
        () => {
          expect(listbox).not.toHaveClass('refreshing');
          expect(journal()).toBeInTheDocument();
        },
        { ...SLOW, interval: 5 },
      );
      return performance.now() - typed;
    });

    // It was indexing the whole time.
    const end = app.indexer.getSnapshot();
    expect(end.state).toBe('indexing');
    // At least a few batches went through while it was measured.
    expect(end.ready - startedAt).toBeGreaterThanOrEqual(16);
    console.info(`indexed while measuring: ${end.ready - startedAt} entries (${end.ready} of ${end.total})`);
    app.indexer.close();
  }, 180_000);
});
