// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { fakePlatform } from '../../../tests/fakePlatform';
import type { setup } from '../../../tests/helpers';
import { renderWithApp } from '../../../tests/render';
import { App } from '@/app/App';
import type { IndexerSnapshot, JournalIndexer } from '@/app/journalIndexer';
import { indexBatch } from '@/features/ask/companionJournal';
import { settingsKeys } from '@/features/settings/hooks';

// Search's *Similar in meaning* section (V1.4.1, task 78.1; SEM-5, SEM-6, SRCH-2).

vi.mock('@/app/startup', () => ({ afterInteractive: () => {}, markInteractive: () => {} }));

type Ctx = Awaited<ReturnType<typeof setup>>;
const MODEL = 'mxbai-embed-large:latest';
/** Unit vectors at an angle: cos(θ) to [1, 0] is the similarity to "overwhelmed". */
const at = (similarity: number) => [similarity, Math.sqrt(1 - similarity * similarity)];

/** An indexer that reports what a test says, so the section's conditions can be set. */
function stubIndexer(snapshot: IndexerSnapshot): JournalIndexer {
  return {
    subscribe: () => () => {},
    getSnapshot: () => snapshot,
    clear: async () => {},
    start: () => {},
    close: () => {},
    whenIdle: async () => {},
  };
}

interface Options {
  settings?: Record<string, unknown>;
  snapshot?: IndexerSnapshot;
  clear?: () => Promise<void>;
  more?: (ctx: Ctx) => Promise<unknown>;
}

async function open({
  settings = {},
  snapshot = { state: 'ready', ready: 3, total: 3 },
  clear = async () => {},
  more,
}: Options = {}) {
  const platform = fakePlatform();
  platform.aiStatus = {
    running: true,
    models: [
      { name: MODEL, sizeBytes: 669e6, kind: 'embedding', digest: 'd1' },
      { name: 'qwen2.5:7b', sizeBytes: 4.7e9, kind: 'chat', digest: 'q1' },
    ],
  };
  // The first key a text contains wins: "Rough week" has both words, and reads as "piled".
  platform.aiVectors.set('piled', at(0.9));
  platform.aiVectors.set('lists', at(0.86));
  platform.aiVectors.set('overwhelmed', [1, 0]);
  const ids: Record<string, string> = {};
  const app = await renderWithApp(
    async (ctx) => {
      const { repos } = ctx;
      for (const [k, v] of Object.entries({
        'onboarding.completed': true,
        date_format: 'yyyy-MM-dd',
        'ai.enabled': true,
        'ai.journal_access': true,
        'ai.model': 'qwen2.5:7b',
        'ai.embed_model': MODEL,
        ...settings,
      }))
        await repos.settings.set(k as never, v as never);
      const add = async (key: string, input: Parameters<typeof repos.journal.create>[0]) => {
        ctx.clock.advance();
        ids[key] = (await repos.journal.create(input)).id;
      };
      await add('week', {
        entryDate: '2026-08-12',
        title: 'Rough week',
        body: 'Everything piled up and I felt overwhelmed.',
      });
      await add('sunday', { entryDate: '2026-08-03', title: 'Sunday', body: 'Work piled up again.' });
      await add('move', { entryDate: '2026-07-20', body: 'Lists on lists before the move.' });
      await more?.(ctx);
      const signal = new AbortController().signal;
      const index = { model: MODEL, digest: 'd1', documentPrefix: '' };
      while (
        await indexBatch(repos, platform.ai, { 'ai.journal_access': true }, index, { limit: 8, signal })
      );
      return <App />;
    },
    { route: '/journal', platform, indexer: { ...stubIndexer(snapshot), clear } },
  );
  await screen.findByRole('heading', { level: 1 });
  return { ...app, ids };
}

const box = () => screen.getByRole('combobox', { name: 'Search' });
const results = () => screen.getByRole('listbox', { name: 'Search results' });
const group = (name: RegExp) => within(results()).queryByRole('group', { name });
const findGroup = (name: RegExp) => within(results()).findByRole('group', { name }, { timeout: 3000 });
const titles = (g: HTMLElement) =>
  within(g)
    .queryAllByRole('option')
    .map((o) => o.querySelector('.search-option-title')?.textContent);
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });

describe('Search: Similar in meaning (task 78.1)', () => {
  it('lists entries similar in meaning after the word matches, none repeated (SEM-5)', async () => {
    const { platform } = await open();
    type('overwhelmed');
    await findGroup(/Similar in meaning/);
    // "Rough week" uses the word, so it's under Journal only.
    expect(titles(await findGroup(/^Journal/))).toEqual(['Rough week']);
    await waitFor(() => expect(titles(group(/Similar in meaning/)!)).toEqual(['Sunday', '2026-07-20']));
    // Journal, then the new section.
    const names = within(results())
      .getAllByRole('group')
      .map((g) => g.getAttribute('aria-labelledby') && g.querySelector('.search-group-title')?.textContent);
    expect(names[0]).toMatch(/^Journal/);
    expect(names[1]).toMatch(/^Similar in meaning/);
    // Title, its date, and the start of the matching part, without the title or highlighting.
    const sunday = within(group(/Similar in meaning/)!).getAllByRole('option')[0]!;
    expect(sunday).toHaveTextContent('Sunday2026-08-03Work piled up again.');
    expect(sunday.querySelector('mark')).toBeNull();
    // The query went to the search model, with its prefix.
    expect(platform.aiEmbeds.at(-1)!.inputs[0]).toMatch(/: overwhelmed$/);
    expect((await axe.run(results())).violations).toEqual([]);
  });

  it('has an index made by another model built again, once, and shows word results (SEM-3)', async () => {
    const clear = vi.fn(async () => {});
    const { platform } = await open({ clear });
    platform.aiDims = 768;
    type('overwhelmed');
    await waitFor(() => expect(clear).toHaveBeenCalled());
    expect(titles(await findGroup(/^Journal/))).toEqual(['Rough week']);
    await waitFor(() => expect(group(/Similar in meaning/)).toBeNull());
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it('shows only what the chat model keeps when it answers (SEM-5)', async () => {
    const { platform } = await open();
    // Sent least similar first: [1] the move, [2] Sunday, [3] Rough week.
    platform.aiRoutes.push('{"entries":[1]}');
    type('overwhelmed');
    await findGroup(/Similar in meaning/);
    await waitFor(() => expect(titles(group(/Similar in meaning/)!)).toEqual(['2026-07-20']));
    expect(platform.aiRequests.at(-1)).toMatchObject({ op: 'route', model: 'qwen2.5:7b' });
  });

  it('says Checking… while it waits, and gives up waiting after 2 s (SEM-6)', async () => {
    const { platform } = await open();
    platform.ai.route.mockImplementationOnce(() => new Promise(() => {}));
    type('overwhelmed');
    const similar = await findGroup(/Similar in meaning/);
    expect(within(similar).getByText('Checking…')).toBeInTheDocument();
    // The word matches don't wait for it.
    expect(titles(await findGroup(/^Journal/))).toEqual(['Rough week']);
    await waitFor(() => expect(titles(group(/Similar in meaning/)!)).toEqual(['Sunday', '2026-07-20']), {
      timeout: 3500,
    });
    expect(within(group(/Similar in meaning/)!).queryByText('Checking…')).toBeNull();
  });

  it('a new search cancels the one before', async () => {
    const { platform } = await open();
    let first: AbortSignal | undefined;
    platform.ai.route.mockImplementationOnce((_m, _msgs, _s, signal) => {
      first = signal;
      return new Promise(() => {});
    });
    type('overwhelmed');
    await waitFor(() => expect(first).toBeDefined());
    type('overwhelmed lists');
    await waitFor(() => expect(first!.aborted).toBe(true));
  });

  it('turning journal access off cancels a search under way, and the section goes', async () => {
    const { platform, queryClient, repos } = await open();
    let signal: AbortSignal | undefined;
    platform.ai.route.mockImplementationOnce((_m, _msgs, _s, given) => {
      signal = given;
      return new Promise(() => {});
    });
    type('overwhelmed');
    await waitFor(() => expect(signal).toBeDefined());
    await repos.settings.set('ai.journal_access', false);
    queryClient.setQueryData(settingsKeys.all, await repos.settings.getAll());
    await waitFor(() => expect(signal!.aborted).toBe(true));
    await waitFor(() => expect(group(/Similar in meaning/)).toBeNull());
  });

  it('the search filters apply to it (SEM-5, SRCH-4)', async () => {
    await open();
    type('overwhelmed');
    await waitFor(() => expect(titles(group(/Similar in meaning/)!)).toHaveLength(2), { timeout: 3000 });
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    fireEvent.change(within(screen.getByRole('group', { name: 'Search filters' })).getByLabelText('From'), {
      target: { value: '2026-08-01' },
    });
    await waitFor(() => expect(titles(group(/Similar in meaning/)!)).toEqual(['Sunday']), { timeout: 3000 });
  });

  it('says how far the index is while it is being built', async () => {
    await open({ snapshot: { state: 'indexing', ready: 2, total: 5 } });
    type('overwhelmed');
    await waitFor(() =>
      expect(group(/Similar in meaning \(still learning your journal: 40%\)/)).not.toBeNull(),
    );
  });

  it('is not there, and asks nothing, when it is not available (SEM-6)', async () => {
    const cases: Options[] = [
      { settings: { 'ai.enabled': false } },
      { settings: { 'ai.journal_access': false } },
      { settings: { 'ai.embed_model': '' } },
      { snapshot: { state: 'paused', reason: 'program_not_running', ready: 3, total: 3 } },
      { snapshot: { state: 'indexing', ready: 0, total: 3 } },
    ];
    for (const c of cases) {
      const { platform, unmount } = await open(c);
      const sent = platform.aiEmbeds.length;
      type('overwhelmed');
      await waitFor(() => expect(group(/^Journal/)).not.toBeNull());
      await new Promise((r) => setTimeout(r, 50));
      expect(group(/Similar in meaning/), JSON.stringify(c)).toBeNull();
      expect(platform.aiEmbeds, JSON.stringify(c)).toHaveLength(sent);
      unmount();
    }
  });

  it('shows no section when nothing is similar enough', async () => {
    const { platform } = await open();
    type('tomatoes');
    await waitFor(() => expect(platform.aiEmbeds.at(-1)!.inputs[0]).toMatch(/tomatoes$/));
    await waitFor(() => expect(screen.getByText('Nothing matches “tomatoes”.')).toBeInTheDocument(), {
      timeout: 3000,
    });
    expect(group(/Similar in meaning/)).toBeNull();
  });
});
