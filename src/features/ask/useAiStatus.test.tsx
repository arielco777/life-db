// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import { fakePlatform } from '../../../tests/fakePlatform';
import { renderWithApp } from '../../../tests/render';
import { aiState } from './aiState';
import { RECOMMENDED_MODELS } from './models';
import { useAiStatus } from './useAiStatus';
import type { AiStatus } from '@/platform/PlatformService';

const model = (name: string) => ({ name, sizeBytes: 1, kind: 'chat' as const });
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

  it('recommends three different models', () => {
    expect(new Set(RECOMMENDED_MODELS.map((m) => m.name)).size).toBe(3);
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
