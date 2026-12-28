// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import { fakePlatform } from '../../../tests/fakePlatform';
import { renderWithApp } from '../../../tests/render';
import { aiState, searchModels, searchModelState } from './aiState';
import { embedModelInfo, modelSize, RECOMMENDED_EMBED_MODELS, RECOMMENDED_MODELS } from './models';
import { useAiStatus } from './useAiStatus';
import type { AiStatus } from '@/platform/PlatformService';

const model = (name: string) => ({ name, sizeBytes: 1, kind: 'chat' as const, digest: `sha-${name}` });
const running = (version: string, ...names: string[]): AiStatus => ({
  running: true,
  version,
  models: names.map(model),
});

describe('aiState (AI-2, design §3.3)', () => {
  it.each<[string, AiStatus, string, object]>([
    ['not running', { running: false, models: [] }, 'a', { kind: 'no_ollama' }],
    ['too old', running('0.4.9', 'a'), 'a', { kind: 'too_old', version: '0.4.9' }],
    ['no models', running('0.5.0'), 'a', { kind: 'no_model' }],
    ['chosen model removed', running('0.5.0', 'b'), 'a', { kind: 'model_missing', model: 'a' }],
    ['none chosen yet', running('0.5.0', 'b', 'c'), '', { kind: 'ready', model: 'b' }],
    ['ready', running('0.5.0', 'b', 'a'), 'a', { kind: 'ready', model: 'a' }],
  ])('%s', (_name, status, chosen, expected) => {
    expect(aiState(status, chosen)).toEqual(expected);
  });

  it('never uses an embedding model, which cannot answer', () => {
    const embed = { ...model('embed'), kind: 'embedding' as const };
    const status = running('0.5.0', 'a');
    expect(aiState({ ...status, models: [embed, ...status.models] }, '')).toEqual({
      kind: 'ready',
      model: 'a',
    });
    expect(aiState({ ...status, models: [embed] }, '')).toEqual({ kind: 'no_model' });
  });

  it.each([
    ['0.5.0-rc1', 'ready'],
    ['0.10.2', 'ready'],
    ['1.0.0', 'ready'],
    ['main', 'ready'],
    ['0.4.12-rc3', 'too_old'],
    ['0.3.0', 'too_old'],
  ])('version %s is %s', (version, kind) => {
    expect(aiState(running(version, 'a'), 'a').kind).toBe(kind);
  });

  it('recommends only qwen2.5:7b', () => {
    expect(RECOMMENDED_MODELS.map((m) => m.name)).toEqual(['qwen2.5:7b']);
  });
});

describe('search models (SEM-1)', () => {
  const embed = { ...model('mxbai-embed-large:latest'), kind: 'embedding' as const };
  const status = { ...running('0.5.0', 'qwen2.5:7b'), models: [model('qwen2.5:7b'), embed] };

  it('lists only models that can embed', () => {
    expect(searchModels(status)).toEqual([embed]);
  });

  it.each([
    ['none chosen, although Ollama has one', '', { kind: 'no_model' }],
    ['the chosen one was removed', 'gone', { kind: 'model_missing', model: 'gone' }],
    ['a chat model can’t be one', 'qwen2.5:7b', { kind: 'model_missing', model: 'qwen2.5:7b' }],
    ['ready', embed.name, { kind: 'ready', model: embed.name, digest: embed.digest }],
  ])('%s', (_name, chosen, expected) => {
    expect(searchModelState(status, chosen)).toEqual(expected);
  });

  it('the recommended one is named as Ollama lists it, with its prefixes', () => {
    expect(RECOMMENDED_EMBED_MODELS.map((m) => m.name)).toEqual(['mxbai-embed-large:latest']);
    expect(embedModelInfo('mxbai-embed-large:latest')).toMatchObject({
      documentPrefix: '',
      // The space at the end belongs to it.
      queryPrefix: 'Represent this sentence for searching relevant passages: ',
      floor: 0.47,
      margin: 0.07,
    });
    expect(embedModelInfo('other:latest')).toEqual({
      documentPrefix: '',
      queryPrefix: '',
      floor: 0.47,
      margin: 0.07,
    });
  });

  it.each([
    [274_302_450, '274 MB'],
    [999_400_000, '999 MB'],
    [999_600_000, '1.0 GB'],
    [4_683_087_332, '4.7 GB'],
  ])('shows %d bytes as %s', (bytes, text) => {
    expect(modelSize(bytes)).toBe(text);
  });
});

describe('useAiStatus', () => {
  function Probe() {
    const { state, checkAgain } = useAiStatus();
    return (
      <button onClick={checkAgain}>
        {state.kind} {'model' in state ? state.model : ''}
      </button>
    );
  }

  it("doesn't contact Ollama while the companion is off", async () => {
    const { platform } = await renderWithApp(<Probe />);
    expect(await screen.findByText('off')).toBeInTheDocument();
    expect(platform.ai.status).not.toHaveBeenCalled();
  });

  it('chooses and saves the first model, after checking again', async () => {
    const { platform, repos, user } = await renderWithApp(async ({ repos }) => {
      await repos.settings.set('ai.enabled', true);
      return <Probe />;
    });
    const button = await screen.findByText('no_ollama');
    platform.aiStatus = running('0.5.4', 'qwen2.5:3b', 'llama3.2:3b');
    await user.click(button);
    expect(await screen.findByText('ready qwen2.5:3b')).toBeInTheDocument();
    await waitFor(async () => expect((await repos.settings.getAll())['ai.model']).toBe('qwen2.5:3b'));
  });

  it('keeps a chosen model that Ollama no longer has', async () => {
    const platform = fakePlatform();
    platform.aiStatus = running('0.5.4', 'llama3.2:3b');
    const { repos } = await renderWithApp(
      async ({ repos }) => {
        await repos.settings.set('ai.enabled', true);
        await repos.settings.set('ai.model', 'qwen2.5:7b');
        return <Probe />;
      },
      { platform },
    );
    expect(await screen.findByText('model_missing qwen2.5:7b')).toBeInTheDocument();
    expect((await repos.settings.getAll())['ai.model']).toBe('qwen2.5:7b');
  });

  it('shows a failed check as no Ollama', async () => {
    const platform = fakePlatform();
    platform.ai.status.mockRejectedValue(new Error('timeout'));
    await renderWithApp(
      async ({ repos }) => {
        await repos.settings.set('ai.enabled', true);
        return <Probe />;
      },
      { platform },
    );
    expect(await screen.findByText('no_ollama')).toBeInTheDocument();
  });
});

describe('other AI programs (V1.4.2, AI-22, AI-23, AI-24)', () => {
  const unloaded = (name: string) => ({ ...model(name), loaded: false });

  it.each<[string, AiStatus, string, Parameters<typeof aiState>[2], object]>([
    ['needs a key', { running: true, needsKey: true, models: [] }, '', 'llama_cpp', { kind: 'needs_key' }],
    [
      'loading',
      { running: true, loading: true, models: [model('a')] },
      'a',
      'llama_cpp',
      { kind: 'loading' },
    ],
    [
      'no version is not too old',
      { running: true, models: [model('a')] },
      'a',
      'llama_cpp',
      { kind: 'ready', model: 'a' },
    ],
    [
      'llama.cpp with one chat model chooses it',
      { running: true, models: [model('a')] },
      '',
      'llama_cpp',
      { kind: 'ready', model: 'a' },
    ],
    [
      'llama.cpp with two waits for a choice',
      { running: true, models: [model('a'), model('b')] },
      '',
      'llama_cpp',
      { kind: 'choose' },
    ],
    [
      'llama.cpp says the one is unloaded',
      { running: true, models: [unloaded('a')] },
      '',
      'llama_cpp',
      { kind: 'choose' },
    ],
    [
      'another program never chooses',
      { running: true, models: [model('a')] },
      '',
      'openai',
      { kind: 'choose' },
    ],
    [
      'another program, chosen',
      { running: true, models: [model('a')] },
      'a',
      'openai',
      { kind: 'ready', model: 'a' },
    ],
  ])('%s', (_name, status, chosen, program, expected) => {
    expect(aiState(status, chosen, program)).toEqual(expected);
  });

  it('gives the recommended search model’s settings to any name containing it', () => {
    const mxbai = RECOMMENDED_EMBED_MODELS[0]!;
    for (const name of ['mxbai-embed-large-v1', 'mxbai-embed-large-v1-f16.gguf', 'MXBAI-EMBED-LARGE'])
      expect(embedModelInfo(name).queryPrefix).toBe(mxbai.queryPrefix);
    expect(embedModelInfo('nomic-embed-text-v1.5')).toEqual({
      documentPrefix: '',
      queryPrefix: '',
      floor: 0.47,
      margin: 0.07,
    });
  });

  function Probe() {
    const { state, checkAgain } = useAiStatus();
    return (
      <button onClick={checkAgain}>
        {state.kind} {'model' in state ? state.model : ''}
      </button>
    );
  }
  const openWith = (settings: Record<string, unknown>, status: AiStatus) => {
    const platform = fakePlatform();
    platform.aiStatus = status;
    return renderWithApp(
      async ({ repos }) => {
        await repos.settings.set('ai.enabled', true);
        for (const [k, v] of Object.entries(settings)) await repos.settings.set(k as never, v as never);
        return <Probe />;
      },
      { platform },
    );
  };

  it('asks the program in the settings, and checks the model once per session', async () => {
    const { platform, user } = await openWith(
      { 'ai.program': 'llama_cpp', 'ai.port': 9931, 'ai.api_key': 'k', 'ai.model': 'a' },
      { running: true, models: [model('a')] },
    );
    const button = await screen.findByText('ready a');
    expect(platform.aiConnection).toEqual({ program: 'llama_cpp', port: 9931, apiKey: 'k' });
    expect(platform.ai.check).toHaveBeenCalledTimes(1);
    expect(platform.ai.check.mock.calls[0]![0]).toBe('a');
    // Check again asks again.
    await user.click(button);
    await waitFor(() => expect(platform.ai.check).toHaveBeenCalledTimes(2));
  });

  it('shows checking until the check answers, then can’t give structured answers', async () => {
    const platform = fakePlatform();
    platform.aiStatus = { running: true, models: [model('a')] };
    platform.aiUnstructured.add('a');
    let answer: () => void = () => {};
    const checked = new Promise<void>((resolve) => (answer = resolve));
    const check = platform.ai.check.getMockImplementation()!;
    platform.ai.check.mockImplementation(async (m, s) => (await checked, check(m, s)));
    await renderWithApp(
      async ({ repos }) => {
        await repos.settings.set('ai.enabled', true);
        await repos.settings.set('ai.program', 'openai');
        await repos.settings.set('ai.port', 8080);
        await repos.settings.set('ai.model', 'a');
        return <Probe />;
      },
      { platform },
    );
    expect(await screen.findByText('checking')).toBeInTheDocument();
    answer();
    expect(await screen.findByText('no_structured a')).toBeInTheDocument();
  });

  it('never checks Ollama, and never saves a model another program didn’t say is safe', async () => {
    const ollama = await openWith({}, running('0.6.0', 'a'));
    await screen.findByText('ready a');
    expect(ollama.platform.ai.check).not.toHaveBeenCalled();
    ollama.unmount();

    const other = await openWith(
      { 'ai.program': 'openai', 'ai.port': 8080 },
      { running: true, models: [model('a')] },
    );
    await screen.findByText('choose');
    expect((await other.repos.settings.getAll())['ai.model']).toBe('');
  });
});
