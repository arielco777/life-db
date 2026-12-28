// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { Route, Routes } from 'react-router-dom';
import { SettingsPage } from './SettingsPage';
import { fakePlatform, type FakePlatform } from '../../../tests/fakePlatform';
import { renderWithApp } from '../../../tests/render';
import type { IndexerSnapshot, JournalIndexer } from '@/app/journalIndexer';
import type { Settings } from '@/domain/types';
import { AiError, type AiModel } from '@/platform/PlatformService';

const QWEN = { name: 'qwen2.5:3b', sizeBytes: 1_929_912_432, kind: 'chat' as const, digest: 'a' };
const LLAMA = { name: 'llama3.2:3b', sizeBytes: 2_019_393_189, kind: 'chat' as const, digest: 'b' };

const MXBAI: AiModel = {
  name: 'mxbai-embed-large:latest',
  sizeBytes: 669_615_493,
  kind: 'embedding',
  digest: 'c',
};
const NOMIC: AiModel = { ...MXBAI, name: 'nomic-embed-text:latest', sizeBytes: 274_302_450, digest: 'd' };

/** An indexer whose progress the test sets. */
function fakeIndexer() {
  let snapshot: IndexerSnapshot = { state: 'ready', ready: 0, total: 0 };
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    clear: vi.fn(async () => {}),
    start: () => {},
    close: () => {},
    whenIdle: async () => {},
    set: (next: IndexerSnapshot) =>
      act(() => {
        snapshot = next;
        listeners.forEach((l) => l());
      }),
  } satisfies JournalIndexer & { set: unknown };
}

function withModels(...models: AiModel[]): FakePlatform {
  const platform = fakePlatform();
  platform.aiStatus = { running: true, version: '0.6.2', models };
  return platform;
}

async function open(
  platform = fakePlatform(),
  settings: Partial<Settings> = { 'ai.enabled': true },
  indexer = fakeIndexer(),
) {
  const app = await renderWithApp(
    async ({ repos }) => {
      for (const [k, v] of Object.entries(settings))
        await repos.settings.set(k as keyof Settings, v as never);
      return (
        <main>
          <Routes>
            <Route path="/settings/*" element={<SettingsPage />} />
          </Routes>
        </main>
      );
    },
    { route: '/settings/ai', platform, indexer },
  );
  await screen.findByRole('heading', { name: 'AI companion' });
  return { ...app, indexer, saved: async () => app.repos.settings.getAll() };
}

const button = (name: string | RegExp) => screen.findByRole('button', { name });

describe('Settings → AI (AI-1…3, AI-8, AI-14)', () => {
  it('is off by default and asks Ollama only once turned on', async () => {
    const app = await open(withModels(QWEN), {});
    const use = screen.getByRole('checkbox', { name: 'Use the AI companion' });
    expect(use).not.toBeChecked();
    expect(app.platform.ai.status).not.toHaveBeenCalled();

    await app.user.click(use);
    expect(await screen.findByText('Ollama is running with qwen2.5:3b.')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveDisplayValue('qwen2.5:3b (1.9 GB)');
    await waitFor(async () =>
      expect(await app.saved()).toMatchObject({ 'ai.enabled': true, 'ai.model': 'qwen2.5:3b' }),
    );
  });

  it('offers and chooses only models that can chat', async () => {
    const app = await open(withModels(MXBAI, QWEN));
    expect(await screen.findByText('Ollama is running with qwen2.5:3b.')).toBeInTheDocument();
    const model = screen.getByRole('combobox', { name: 'Model' });
    expect(
      within(model)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['qwen2.5:3b (1.9 GB)']);
    await waitFor(async () => expect(await app.saved()).toMatchObject({ 'ai.model': 'qwen2.5:3b' }));
  });

  it('without Ollama, links to it and checks again', async () => {
    const app = await open();
    expect(await screen.findByText(/^Ollama isn't running on this computer\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download a model' })).not.toBeInTheDocument();
    await app.user.click(await button('Open ollama.com'));
    expect(app.platform.openInBrowser).toHaveBeenCalledWith('https://ollama.com/download');

    app.platform.aiStatus = { running: true, version: '0.4.1', models: [QWEN] };
    await app.user.click(await button('Check again'));
    expect(await screen.findByText(/^Your Ollama is too old/)).toBeInTheDocument();
  });

  it('chooses another model, also when the chosen one was removed', async () => {
    const app = await open(withModels(QWEN, LLAMA), { 'ai.enabled': true, 'ai.model': 'qwen2.5:7b' });
    expect(
      await screen.findByText("qwen2.5:7b isn't in Ollama any more. Choose another model."),
    ).toBeInTheDocument();
    const model = screen.getByRole('combobox', { name: 'Model' });
    expect(model).toHaveDisplayValue('qwen2.5:7b (not in Ollama)');
    await app.user.selectOptions(model, 'llama3.2:3b (2.0 GB)');
    expect(await screen.findByText('Ollama is running with llama3.2:3b.')).toBeInTheDocument();
    expect((await app.saved())['ai.model']).toBe('llama3.2:3b');
  });

  it('downloads a first model with progress, and chooses it', async () => {
    const app = await open(withModels());
    let finish = () => {};
    const pull = app.platform.ai.pull.getMockImplementation()!;
    app.platform.ai.pull.mockImplementationOnce(async (model, onProgress, signal) => {
      onProgress(0.42);
      await new Promise<void>((resolve) => (finish = resolve));
      return pull(model, onProgress, signal);
    });
    await app.user.click(await button('Download a model'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getAllByRole('listitem')[0]).toHaveTextContent(
      /^qwen2\.5:7bRecommended4\.7 GB · Best answers/,
    );
    await app.user.click(within(dialog).getByRole('button', { name: 'Download qwen2.5:7b' }));
    expect(await screen.findByLabelText('Downloading… 42%')).toHaveAttribute('value', '0.42');
    // Escape doesn't throw the download away.
    await app.user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Downloading qwen2.5:7b' })).toBeInTheDocument();

    finish();
    expect(await screen.findByText('Ollama is running with qwen2.5:7b.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect((await app.saved())['ai.model']).toBe('qwen2.5:7b');
  });

  it('a later download keeps the chosen model, and is then shown as downloaded', async () => {
    const app = await open(withModels(LLAMA), { 'ai.enabled': true, 'ai.model': 'llama3.2:3b' });
    await app.user.click(await button('Download a model'));
    await app.user.click(await button('Download qwen2.5:7b'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByRole('option', { name: /^qwen2\.5:7b/ })).toBeInTheDocument();
    expect((await app.saved())['ai.model']).toBe('llama3.2:3b');

    await app.user.click(await button('Download a model'));
    expect(screen.getByText('Downloaded')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download qwen2.5:7b' })).not.toBeInTheDocument();
  });

  it('a download can be cancelled, stops with the page, and says why it failed', async () => {
    const app = await open(withModels());
    const signals: AbortSignal[] = [];
    const hang = (_m: string, _p: unknown, signal: AbortSignal) =>
      new Promise<void>((_, reject) => {
        signals.push(signal);
        signal.addEventListener('abort', () => reject(new AiError('cancelled')));
      });
    app.platform.aiError = new AiError('unreachable');
    await app.user.click(await button('Download a model'));
    await app.user.click(await button('Download qwen2.5:7b'));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't reach Ollama. Is it still running?");

    app.platform.ai.pull.mockImplementation(hang);
    await app.user.click(await button('Download qwen2.5:7b'));
    await app.user.click(await button('Cancel'));
    expect(signals[0]!.aborted).toBe(true);
    expect(await button('Download qwen2.5:7b')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await app.user.click(await button('Download qwen2.5:7b'));
    app.unmount();
    expect(signals[1]!.aborted).toBe(true);
  });

  it('asks before giving journal access, not when taking it away', async () => {
    const app = await open();
    const access = screen.getByRole('checkbox', { name: 'Let the companion read my journal' });
    await app.user.click(access);
    const dialog = screen.getByRole('alertdialog', { name: 'Let the companion read your journal?' });
    expect(dialog).toHaveTextContent(
      'It runs on this computer, and nothing leaves it. Entries marked Keep from companion are never read.',
    );
    await app.user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(access).not.toBeChecked();
    expect((await app.saved())['ai.journal_access']).toBe(false);

    await app.user.click(access);
    await app.user.click(await button('Let it read'));
    await waitFor(async () => expect((await app.saved())['ai.journal_access']).toBe(true));
    expect(access).toBeChecked();
    await app.user.click(access);
    await waitFor(async () => expect((await app.saved())['ai.journal_access']).toBe(false));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it.each([
    ['the companion', 'Use the AI companion'],
    ['journal access', 'Let the companion read my journal'],
  ])('turning %s off stops an answer being written (AI-14, AI-18)', async (_name, label) => {
    const app = await open(withModels(QWEN), { 'ai.enabled': true, 'ai.journal_access': true });
    const stop = vi.spyOn(app.runner, 'stop');
    const box = screen.getByRole('checkbox', { name: label });
    await waitFor(() => expect(box).toBeChecked());
    expect(stop).not.toHaveBeenCalled();
    await app.user.click(box);
    expect(stop).toHaveBeenCalledOnce();
  });

  it('lists only search models, and uses none until one is chosen (SEM-1)', async () => {
    const app = await open(withModels(QWEN, NOMIC, MXBAI));
    const model = await screen.findByRole('combobox', { name: 'Search model' });
    expect(model).toHaveDisplayValue('None chosen');
    expect(
      within(model)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['None chosen', 'nomic-embed-text:latest (274 MB)', 'mxbai-embed-large:latest (670 MB)']);
    await waitFor(async () => expect((await app.saved())['ai.model']).toBe('qwen2.5:3b'));
    expect((await app.saved())['ai.embed_model']).toBe('');
    expect(screen.queryByText(/^Search by meaning:/)).not.toBeInTheDocument();

    await app.user.selectOptions(model, MXBAI.name);
    await waitFor(async () => expect((await app.saved())['ai.embed_model']).toBe(MXBAI.name));
    expect(model).toHaveDisplayValue('mxbai-embed-large:latest (670 MB)');
    expect(within(model).queryByRole('option', { name: 'None chosen' })).not.toBeInTheDocument();
    expect(await screen.findByText('Search by meaning: Ready')).toBeInTheDocument();
  });

  it('downloads a search model and chooses it, leaving the chat model alone', async () => {
    const app = await open(withModels(QWEN));
    await app.user.click(await button('Download a search model'));
    const dialog = screen.getByRole('dialog', { name: 'Download a search model' });
    expect(screen.queryByRole('combobox', { name: 'Search model' })).not.toBeInTheDocument();
    expect(
      within(dialog)
        .getAllByRole('listitem')
        .map((l) => l.textContent),
    ).toEqual(['mxbai-embed-large:latestRecommended669 MB · EnglishDownload']);
    await app.user.click(within(dialog).getByRole('button', { name: 'Download mxbai-embed-large:latest' }));
    const model = await screen.findByRole('combobox', { name: 'Search model' });
    await waitFor(() => expect(model).toHaveDisplayValue(/^mxbai-embed-large:latest \(/));
    expect(await app.saved()).toMatchObject({ 'ai.embed_model': MXBAI.name, 'ai.model': 'qwen2.5:3b' });
  });

  it('a later search model download keeps the chosen one, and a chat model is chosen on its own', async () => {
    const app = await open(withModels(NOMIC), { 'ai.enabled': true, 'ai.embed_model': NOMIC.name });
    await app.user.click(await button('Download a search model'));
    await app.user.click(await button('Download mxbai-embed-large:latest'));
    expect(await screen.findByRole('option', { name: /^mxbai-embed-large/ })).toBeInTheDocument();
    expect(await app.saved()).toMatchObject({ 'ai.embed_model': NOMIC.name, 'ai.model': '' });

    await app.user.click(await button('Download a model'));
    await app.user.click(await button('Download qwen2.5:7b'));
    await waitFor(async () =>
      expect(await app.saved()).toMatchObject({ 'ai.embed_model': NOMIC.name, 'ai.model': 'qwen2.5:7b' }),
    );
  });

  it('says when the search model was removed, and a download takes its place', async () => {
    const app = await open(withModels(QWEN), { 'ai.enabled': true, 'ai.embed_model': 'gone:latest' });
    expect(await screen.findByRole('combobox', { name: 'Search model' })).toHaveDisplayValue(
      'gone:latest (not in Ollama)',
    );
    await app.user.click(await button('Download a search model'));
    await app.user.click(await button('Download mxbai-embed-large:latest'));
    await waitFor(async () => expect((await app.saved())['ai.embed_model']).toBe(MXBAI.name));
  });

  it('names the chosen program when indexing waits for it (V1.4.2, AI-22)', async () => {
    const { indexer } = await open(withModels(QWEN, MXBAI), {
      'ai.enabled': true,
      'ai.embed_model': MXBAI.name,
      'ai.program': 'llama_cpp',
      'ai.port': 9931,
    });
    indexer.set({ state: 'paused', reason: 'program_not_running', ready: 0, total: 9 });
    expect(await screen.findByText("Search by meaning: Paused: llama.cpp isn't running")).toBeInTheDocument();
  });

  it('shows how far the index is, and why it is paused (SEM-3)', async () => {
    const { indexer } = await open(withModels(QWEN, MXBAI), {
      'ai.enabled': true,
      'ai.embed_model': MXBAI.name,
    });
    indexer.set({ state: 'indexing', ready: 1240, total: 3000 });
    const progress = await screen.findByLabelText('Search by meaning: 1,240 of 3,000 entries ready');
    expect(progress).toHaveAttribute('value', '1240');
    expect(progress).toHaveAttribute('max', '3000');

    for (const [reason, text] of [
      ['companion_off', 'the AI companion is off'],
      ['journal_access_off', 'journal access is off'],
      ['no_search_model', 'no search model is chosen'],
      ['search_model_missing', "the search model isn't in Ollama any more"],
      ['program_not_running', "Ollama isn't running"],
      ['needs_key', 'Ollama needs an access key'],
      ['program_loading', 'Ollama is loading a model'],
    ] as const) {
      indexer.set({ state: 'paused', reason, ready: 5, total: 9 });
      expect(screen.getByText(`Search by meaning: Paused: ${text}`)).toBeInTheDocument();
    }
    indexer.set({ state: 'failed', ready: 5, total: 9, error: 'out of memory' });
    expect(
      screen.getByText('Search by meaning: Stopped by a problem, and will try again: out of memory'),
    ).toBeInTheDocument();
    indexer.set({ state: 'ready', ready: 9, total: 9 });
    expect(screen.getByText('Search by meaning: Ready')).toBeInTheDocument();
  });

  it('still says why it is paused with the companion off', async () => {
    const { indexer } = await open(withModels(QWEN), { 'ai.embed_model': MXBAI.name });
    indexer.set({ state: 'paused', reason: 'companion_off', ready: 5, total: 9 });
    expect(await screen.findByText('Search by meaning: Paused: the AI companion is off')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download a search model' })).not.toBeInTheDocument();
  });

  it('clears the search index after asking (SEM-4)', async () => {
    const app = await open(withModels(QWEN, MXBAI), {
      'ai.enabled': true,
      'ai.journal_access': true,
      'ai.embed_model': MXBAI.name,
    });
    await app.user.click(await button('Clear search index'));
    const dialog = screen.getByRole('alertdialog', { name: 'Clear the search index?' });
    await app.user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(app.indexer.clear).not.toHaveBeenCalled();

    await app.user.click(await button('Clear search index'));
    await app.user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Clear search index' }),
    );
    expect(await screen.findByText('Search index cleared.')).toBeInTheDocument();
    expect(app.indexer.clear).toHaveBeenCalledOnce();

    app.indexer.clear.mockRejectedValueOnce(new Error('disk is full'));
    await app.user.click(await button('Clear search index'));
    await app.user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Clear search index' }),
    );
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(screen.queryByText('Search index cleared.')).not.toBeInTheDocument();
  });

  it('works with the real indexer: builds, clears and rebuilds, and access off deletes it all', async () => {
    const platform = withModels(QWEN, MXBAI);
    const app = await renderWithApp(
      async ({ repos }) => {
        await repos.settings.set('ai.enabled', true);
        await repos.settings.set('ai.journal_access', true);
        await repos.journal.create({ entryDate: '2026-08-01', title: 'Lake', body: 'We swam all day.' });
        return (
          <main>
            <Routes>
              <Route path="/settings/*" element={<SettingsPage />} />
            </Routes>
          </main>
        );
      },
      { route: '/settings/ai', platform, startIndexer: true },
    );
    const count = () => app.repos.journalChunks.count(MXBAI.name);
    // Nothing is read until a search model is chosen.
    const model = await screen.findByRole('combobox', { name: 'Search model' });
    await act(() => app.indexer.whenIdle());
    expect(platform.aiEmbeds).toEqual([]);

    await app.user.selectOptions(model, MXBAI.name);
    expect(await screen.findByText('Search by meaning: Ready')).toBeInTheDocument();
    expect(await count()).toMatchObject({ ready: 1, total: 1 });
    expect(platform.aiEmbeds).toHaveLength(1);

    await app.user.click(await button('Clear search index'));
    await app.user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Clear search index' }),
    );
    expect(await screen.findByText('Search index cleared.')).toBeInTheDocument();
    await waitFor(() => expect(platform.aiEmbeds).toHaveLength(2));
    await act(() => app.indexer.whenIdle());

    await app.user.click(screen.getByRole('checkbox', { name: 'Let the companion read my journal' }));
    expect(await screen.findByText('Search by meaning: Paused: journal access is off')).toBeInTheDocument();
    expect(await count()).toMatchObject({ ready: 0 });
    app.indexer.close();
  });

  it('has nothing to clear without journal access, which says what it is for (AI-14)', async () => {
    await open(withModels(QWEN, MXBAI), { 'ai.enabled': true, 'ai.embed_model': MXBAI.name });
    expect(await screen.findByText('Search by meaning: Ready')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear search index' })).not.toBeInTheDocument();
    expect(
      screen.getByRole('checkbox', { name: 'Let the companion read my journal' }),
    ).toHaveAccessibleDescription(
      'Entries marked “Keep from companion” are never read. This also lets Life DB search your journal by meaning, with your chat model checking the results.',
    );
  });

  it('cleans up chats, with the companion off too', async () => {
    const app = await open(undefined, {});
    await app.repos.aiChats.create('How did I sleep?');
    await app.user.selectOptions(
      screen.getByRole('combobox', { name: 'Delete chats older than' }),
      '90 days',
    );
    await waitFor(async () => expect((await app.saved())['ai.chats_keep_days']).toBe(90));

    await app.user.click(await button('Delete all chats'));
    expect(await app.repos.aiChats.list()).toHaveLength(1);
    const dialog = screen.getByRole('alertdialog');
    await app.user.click(within(dialog).getByRole('button', { name: 'Delete all chats' }));
    expect(await screen.findByText('All chats deleted.')).toBeInTheDocument();
    expect(await app.repos.aiChats.list()).toEqual([]);
  });

  it('passes axe with everything shown, and in the download dialogs (NFR-54)', async () => {
    const app = await open(withModels(QWEN, MXBAI), {
      'ai.enabled': true,
      'ai.journal_access': true,
      'ai.embed_model': MXBAI.name,
    });
    await screen.findByRole('combobox', { name: 'Search model' });
    const check = async () =>
      (await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })).violations;
    expect(await check()).toEqual([]);
    app.indexer.set({ state: 'indexing', ready: 1, total: 3 });
    expect(await check()).toEqual([]);
    for (const name of ['Download a model', 'Download a search model']) {
      await app.user.click(await button(name));
      expect(await check()).toEqual([]);
      await app.user.click(await button('Close'));
    }
  });

  describe('AI program (V1.4.2, AI-20, AI-21, AI-25, AI-26)', () => {
    const CPP: AiModel = { name: 'qwen2.5-7b-instruct', sizeBytes: 0, kind: 'chat', digest: '' };
    const program = (name: string) => screen.findByRole('radio', { name });

    it('switches program: clears models and key, sets the usual port, connects, clears the index', async () => {
      const platform = withModels(QWEN, MXBAI);
      const app = await open(platform, {
        'ai.enabled': true,
        'ai.model': QWEN.name,
        'ai.embed_model': MXBAI.name,
      });
      expect(await program('Ollama')).toBeChecked();
      expect(screen.queryByLabelText('Access key')).not.toBeInTheDocument();
      // Nothing answers there yet, so no model is chosen by itself afterwards.
      platform.aiStatus = { running: false, models: [] };
      await app.user.click(await program('llama.cpp'));
      await waitFor(() => expect(app.indexer.clear).toHaveBeenCalledOnce());
      expect(await app.saved()).toMatchObject({
        'ai.program': 'llama_cpp',
        'ai.port': 9931,
        'ai.model': '',
        'ai.embed_model': '',
        'ai.api_key': '',
      });
      expect(platform.aiConnection).toEqual({ program: 'llama_cpp', port: 9931, apiKey: '' });
      expect(await screen.findByLabelText('Port')).toHaveValue('9931');
      expect(screen.getByText(/Life DB talks only to llama.cpp at\s+127.0.0.1:9931/)).toBeInTheDocument();
      expect(screen.queryByText(/If the program on this port sends your questions/)).not.toBeInTheDocument();
      await app.user.click(await program('Other program (OpenAI-compatible)'));
      expect(
        await screen.findByText(
          'Life DB only connects to this computer. If the program on this port sends your questions to an online service or another computer, they leave this computer with it.',
        ),
      ).toBeInTheDocument();
      await waitFor(async () => expect((await app.saved())['ai.port']).toBe(8080));
    });

    it('takes a port from 1024 to 65535', async () => {
      const app = await open(withModels(QWEN), { 'ai.enabled': true });
      const port = await screen.findByLabelText('Port');
      await app.user.clear(port);
      await app.user.type(port, '80{Enter}');
      expect(await screen.findByText('Enter a port from 1024 to 65535.')).toBeInTheDocument();
      expect(port).toHaveAttribute('aria-invalid', 'true');
      expect((await app.saved())['ai.port']).toBe(11434);
      await app.user.clear(port);
      await app.user.type(port, '11435{Enter}');
      await waitFor(async () => expect((await app.saved())['ai.port']).toBe(11435));
      expect(app.indexer.clear).toHaveBeenCalledOnce();
      expect(screen.queryByText('Enter a port from 1024 to 65535.')).not.toBeInTheDocument();
    });

    it('looks for programs only when asked, and uses the one chosen', async () => {
      const platform = withModels(QWEN);
      const app = await open(platform, { 'ai.enabled': true });
      expect(platform.ai.findPrograms).not.toHaveBeenCalled();
      await app.user.click(await button('Look for AI programs'));
      expect(
        await screen.findByText(
          'No AI program is answering on the usual ports. Start one, or enter its port.',
        ),
      ).toBeInTheDocument();
      platform.aiFound = [
        { program: 'ollama', port: 11434, needsKey: false },
        { program: 'llama_cpp', port: 9931, needsKey: false },
        { program: 'openai', port: 1234, needsKey: true },
      ];
      await app.user.click(await button('Look for AI programs'));
      expect(await button('Use Other program on port 1234 (needs a key)')).toBeInTheDocument();
      // The one in use changes nothing.
      await app.user.click(await button('Use Ollama on port 11434'));
      expect(app.indexer.clear).not.toHaveBeenCalled();
      await app.user.click(await button('Use llama.cpp on port 9931'));
      await waitFor(async () =>
        expect(await app.saved()).toMatchObject({ 'ai.program': 'llama_cpp', 'ai.port': 9931 }),
      );
    });

    it('keeps an access key as dots, saves it on leaving the field, and sends it to the program', async () => {
      const platform = fakePlatform();
      platform.aiStatus = { running: true, needsKey: true, models: [] };
      const app = await open(platform, { 'ai.enabled': true, 'ai.program': 'llama_cpp', 'ai.port': 9931 });
      expect(await screen.findByText('llama.cpp needs an access key. Add it below.')).toBeInTheDocument();
      const key = screen.getByLabelText('Access key');
      expect(key).toHaveAttribute('type', 'password');
      expect(key).toHaveAttribute('autocomplete', 'off');
      platform.aiStatus = { running: true, models: [CPP] };
      await app.user.type(key, 's3cret');
      await app.user.tab();
      await waitFor(async () => expect((await app.saved())['ai.api_key']).toBe('s3cret'));
      expect(platform.aiConnection).toEqual({ program: 'llama_cpp', port: 9931, apiKey: 's3cret' });
      expect(await screen.findByText('llama.cpp is running with qwen2.5-7b-instruct.')).toBeInTheDocument();
    });

    it('offers no downloads for other programs: a hint, sizes only when known, and why search has no model', async () => {
      const platform = fakePlatform();
      platform.aiStatus = { running: true, models: [CPP] };
      await open(platform, { 'ai.enabled': true, 'ai.program': 'llama_cpp', 'ai.port': 9931 });
      expect(await screen.findByText('llama.cpp is running with qwen2.5-7b-instruct.')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Load or download models in llama.cpp. Life DB works best with Qwen2.5 7B Instruct.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Download/ })).not.toBeInTheDocument();
      expect(screen.getByRole('option', { name: 'qwen2.5-7b-instruct' })).toBeInTheDocument();
      expect(
        screen.getByText(
          /router mode with an embedding model as well, and turn on embeddings for that model\./,
        ),
      ).toBeInTheDocument();
    });

    it('shows a model named by its file’s path as the file, and saves the whole name', async () => {
      const platform = fakePlatform();
      const file = (name: string) => ({ ...CPP, name });
      platform.aiStatus = { running: true, models: [file('/home/me/a/qwen.gguf')] };
      const app = await open(platform, { 'ai.enabled': true, 'ai.program': 'llama_cpp', 'ai.port': 9931 });
      expect(await screen.findByText('llama.cpp is running with qwen.gguf.')).toBeInTheDocument();
      expect(screen.getByRole('option', { name: 'qwen.gguf' })).toBeInTheDocument();
      await waitFor(async () => expect((await app.saved())['ai.model']).toBe('/home/me/a/qwen.gguf'));
      // Two files with the same name are told apart.
      platform.aiStatus = {
        running: true,
        models: [file('/home/me/a/qwen.gguf'), file('/home/me/b/qwen.gguf')],
      };
      await app.user.click(await button('Check again'));
      expect(await screen.findByRole('option', { name: '/home/me/b/qwen.gguf' })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: '/home/me/a/qwen.gguf' })).toBeInTheDocument();
    });

    it('waits for a choice when another program offers models', async () => {
      const platform = fakePlatform();
      platform.aiStatus = { running: true, models: [CPP, { ...CPP, name: 'other' }] };
      const app = await open(platform, { 'ai.enabled': true, 'ai.program': 'openai', 'ai.port': 8080 });
      expect(
        await screen.findByText('Your AI program is running. Choose a model below.'),
      ).toBeInTheDocument();
      expect(
        screen.getByText("This program isn't offering a search model. Load an embedding model in it."),
      ).toBeInTheDocument();
      await app.user.selectOptions(screen.getByRole('combobox', { name: 'Model' }), 'other');
      await waitFor(async () => expect((await app.saved())['ai.model']).toBe('other'));
      expect(await screen.findByText('Your AI program is running with other.')).toBeInTheDocument();
    });

    it('asks a program again when switching back to it (AI-20)', async () => {
      const platform = withModels(QWEN);
      const app = await open(platform, { 'ai.enabled': true, 'ai.model': QWEN.name });
      expect(await screen.findByText(`Ollama is running with ${QWEN.name}.`)).toBeInTheDocument();
      platform.aiStatus = { running: false, models: [] };
      await app.user.click(await program('llama.cpp'));
      expect(await screen.findByText(/Nothing is answering on port 9931/)).toBeInTheDocument();
      await app.user.click(await program('Ollama'));
      expect(await screen.findByText(/^Ollama isn't running on this computer/)).toBeInTheDocument();
    });

    it('a click on a program right after typing a port isn’t lost', async () => {
      const app = await open(withModels(QWEN), { 'ai.enabled': true });
      const port = await screen.findByLabelText('Port');
      await app.user.clear(port);
      await app.user.type(port, '12000');
      await app.user.click(await program('llama.cpp'));
      // The port's switch runs first, then the click's: it ends on llama.cpp with its own port.
      await waitFor(async () =>
        expect(await app.saved()).toMatchObject({ 'ai.program': 'llama_cpp', 'ai.port': 9931 }),
      );
      await waitFor(() => expect(screen.getByLabelText('Port')).toHaveValue('9931'));
    });

    it('a click on a program’s name right after typing a port isn’t lost either', async () => {
      const app = await open(withModels(QWEN), { 'ai.enabled': true });
      const port = await screen.findByLabelText('Port');
      await app.user.clear(port);
      await app.user.type(port, '12000');
      // The text can't take focus, so the port is saved first; the switch to llama.cpp follows.
      await app.user.click(screen.getByText('llama.cpp'));
      await waitFor(async () =>
        expect(await app.saved()).toMatchObject({ 'ai.program': 'llama_cpp', 'ai.port': 9931 }),
      );
      await waitFor(() => expect(screen.getByLabelText('Port')).toHaveValue('9931'));
    });

    it('a typed port is saved when focus leaves the group', async () => {
      const app = await open(withModels(QWEN), { 'ai.enabled': true });
      const port = await screen.findByLabelText('Port');
      await app.user.clear(port);
      await app.user.type(port, '12000');
      await app.user.click(screen.getByRole('heading', { name: 'AI companion' }));
      await waitFor(async () => expect((await app.saved())['ai.port']).toBe(12000));
      expect(app.indexer.clear).toHaveBeenCalledOnce();
    });

    it('a port, then a key, then a click outside keeps both', async () => {
      const platform = fakePlatform();
      platform.aiStatus = { running: true, models: [CPP] };
      const app = await open(platform, { 'ai.enabled': true, 'ai.program': 'llama_cpp', 'ai.port': 9931 });
      const port = await screen.findByLabelText('Port');
      await app.user.clear(port);
      await app.user.type(port, '12000');
      await app.user.click(screen.getByLabelText('Access key'));
      await app.user.keyboard('k3y');
      await app.user.click(screen.getByRole('heading', { name: 'AI companion' }));
      await waitFor(async () =>
        expect(await app.saved()).toMatchObject({ 'ai.port': 12000, 'ai.api_key': 'k3y' }),
      );
      expect(platform.aiConnection).toEqual({ program: 'llama_cpp', port: 12000, apiKey: 'k3y' });
      expect(screen.getByLabelText('Access key')).toHaveValue('k3y');
    });

    it('a saved key is never saved again for a new port just by passing through its field (AI-25)', async () => {
      const platform = fakePlatform();
      platform.aiStatus = { running: true, models: [CPP] };
      const app = await open(platform, {
        'ai.enabled': true,
        'ai.program': 'llama_cpp',
        'ai.port': 9931,
        'ai.api_key': 'OLD',
      });
      const port = await screen.findByLabelText('Port');
      await app.user.clear(port);
      await app.user.type(port, '12000');
      await app.user.click(screen.getByLabelText('Access key'));
      await app.user.click(screen.getByRole('heading', { name: 'AI companion' }));
      await waitFor(async () => expect((await app.saved())['ai.port']).toBe(12000));
      await waitFor(() => expect(screen.getByLabelText('Access key')).toHaveValue(''));
      expect((await app.saved())['ai.api_key']).toBe('');
      expect(platform.ai.setConnection.mock.calls.map(([c]) => `${c.port}:${c.apiKey}`)).not.toContain(
        '12000:OLD',
      );
    });

    it('a key typed for one program is cleared when choosing another', async () => {
      const platform = fakePlatform();
      platform.aiStatus = { running: true, models: [CPP] };
      const app = await open(platform, { 'ai.enabled': true, 'ai.program': 'llama_cpp', 'ai.port': 9931 });
      await app.user.type(await screen.findByLabelText('Access key'), 'old');
      await app.user.click(screen.getByText('Other program (OpenAI-compatible)'));
      await waitFor(async () =>
        expect(await app.saved()).toMatchObject({
          'ai.program': 'openai',
          'ai.port': 8080,
          'ai.api_key': '',
        }),
      );
      expect(platform.aiConnection).toEqual({ program: 'openai', port: 8080, apiKey: '' });
      expect(screen.getByLabelText('Access key')).toHaveValue('');
    });

    it('a key typed just before leaving the page is still used', async () => {
      const platform = fakePlatform();
      platform.aiStatus = { running: true, models: [CPP] };
      const app = await open(platform, { 'ai.enabled': true, 'ai.program': 'llama_cpp', 'ai.port': 9931 });
      await app.user.type(await screen.findByLabelText('Access key'), 'k2');
      await app.user.click(screen.getByRole('link', { name: 'About' }));
      await screen.findByRole('heading', { name: 'Privacy' });
      await waitFor(() =>
        expect(platform.aiConnection).toEqual({ program: 'llama_cpp', port: 9931, apiKey: 'k2' }),
      );
    });

    it('passes axe with another program and what was found', async () => {
      const platform = fakePlatform();
      platform.aiStatus = { running: true, models: [CPP] };
      platform.aiFound = [{ program: 'llama_cpp', port: 9931, needsKey: true }];
      const app = await open(platform, { 'ai.enabled': true, 'ai.program': 'openai', 'ai.port': 8080 });
      await app.user.click(await button('Look for AI programs'));
      await button('Use llama.cpp on port 9931 (needs a key)');
      expect(
        (await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })).violations,
      ).toEqual([]);
    });
  });
});
