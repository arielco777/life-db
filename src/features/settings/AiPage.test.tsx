// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { Route, Routes } from 'react-router-dom';
import { SettingsPage } from './SettingsPage';
import { fakePlatform, type FakePlatform } from '../../../tests/fakePlatform';
import { renderWithApp } from '../../../tests/render';
import type { Settings } from '@/domain/types';
import { AiError } from '@/platform/PlatformService';

const QWEN = { name: 'qwen2.5:3b', sizeBytes: 1_929_912_432, kind: 'chat' as const };
const LLAMA = { name: 'llama3.2:3b', sizeBytes: 2_019_393_189, kind: 'chat' as const };

function withModels(...models: (typeof QWEN)[]): FakePlatform {
  const platform = fakePlatform();
  platform.aiStatus = { running: true, version: '0.6.2', models };
  return platform;
}

async function open(platform = fakePlatform(), settings: Partial<Settings> = { 'ai.enabled': true }) {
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
    { route: '/settings/ai', platform },
  );
  await screen.findByRole('heading', { name: 'AI companion' });
  return { ...app, saved: async () => app.repos.settings.getAll() };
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
    const platform = withModels(QWEN);
    const embed = { name: 'nomic-embed-text:latest', sizeBytes: 274_302_450, kind: 'embedding' as const };
    platform.aiStatus.models.unshift(embed);
    const app = await open(platform);
    expect(await screen.findByText('Ollama is running with qwen2.5:3b.')).toBeInTheDocument();
    expect(screen.getAllByRole('option', { name: /GB/ }).map((o) => o.textContent)).toEqual([
      'qwen2.5:3b (1.9 GB)',
    ]);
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

  it('a second download keeps the chosen model', async () => {
    const chosen = { ...QWEN, name: 'qwen2.5:7b' };
    const platform = withModels(chosen);
    platform.aiStatus.version = '0.13.1';
    const app = await open(platform, { 'ai.enabled': true, 'ai.model': 'qwen2.5:7b' });
    await app.user.click(await button('Download a model'));
    expect(screen.getByText('Downloaded')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download qwen2.5:7b' })).not.toBeInTheDocument();
    await app.user.click(await button('Download ministral-3:3b'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByRole('option', { name: /^ministral-3:3b/ })).toBeInTheDocument();
    expect((await app.saved())['ai.model']).toBe('qwen2.5:7b');
  });

  it('says when Ollama is too old for a model, without downloading it', async () => {
    const app = await open(withModels(QWEN));
    await app.user.click(await button('Download a model'));
    await app.user.click(await button('Download ministral-3:8b'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your Ollama is too old for ministral-3:8b. Update it from ollama.com.',
    );
    expect(app.platform.ai.pull).not.toHaveBeenCalled();
    await app.user.click(await button('Close'));

    app.platform.aiStatus = { ...app.platform.aiStatus, version: '0.13.1' };
    await app.user.click(await button('Check again'));
    await waitFor(() => expect(app.platform.ai.status).toHaveBeenCalledTimes(2));
    await app.user.click(await button('Download a model'));
    await app.user.click(await button('Download ministral-3:8b'));
    await waitFor(() => expect(app.platform.ai.pull).toHaveBeenCalledOnce());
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

  it('passes axe with everything shown, and in the download dialog (NFR-54)', async () => {
    const app = await open(withModels(QWEN));
    await screen.findByRole('combobox', { name: 'Model' });
    const check = async () =>
      (await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })).violations;
    expect(await check()).toEqual([]);
    await app.user.click(await button('Download a model'));
    expect(await check()).toEqual([]);
  });
});
