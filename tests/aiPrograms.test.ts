import { setup } from './helpers';
import { DEFAULT_SETTINGS } from '@/domain/types';
import { aiKeys } from '@/features/ask/keys';
import { modelLabel, PROGRAMS, programName, switchProgram } from '@/features/ask/programs';

// Other AI programs on this computer: settings and switching (V1.4.2, task 81.1; AI-20, AI-25).

describe('AI program settings (AI-20, AI-25)', () => {
  it('default to Ollama on its usual port, with no access key', async () => {
    const { repos } = await setup();
    expect(DEFAULT_SETTINGS).toMatchObject({ 'ai.program': 'ollama', 'ai.port': 11434, 'ai.api_key': '' });
    expect(await repos.settings.getAll()).toMatchObject({ 'ai.program': 'ollama', 'ai.port': 11434 });
  });

  it('take the three programs and ports from 1024 to 65535 only', async () => {
    const { repos } = await setup();
    for (const program of ['ollama', 'llama_cpp', 'openai'] as const) {
      await repos.settings.set('ai.program', program);
      expect(await repos.settings.get('ai.program')).toBe(program);
    }
    await expect(repos.settings.set('ai.program', 'lm_studio' as never)).rejects.toThrow();
    for (const port of [1024, 9931, 65535]) {
      await repos.settings.set('ai.port', port);
      expect(await repos.settings.get('ai.port')).toBe(port);
    }
    for (const port of [80, 1023, 65536, 8080.5])
      await expect(repos.settings.set('ai.port', port)).rejects.toThrow();
  });

  it('are device settings: the access key, program and port are never exported', async () => {
    const { repos } = await setup();
    await repos.settings.set('ai.program', 'llama_cpp');
    await repos.settings.set('ai.port', 9931);
    await repos.settings.set('ai.api_key', 'sk-secret-key-123');
    const file = JSON.stringify(await repos.transfer.exportAll({ appVersion: '1.4.2' }));
    expect(file).not.toContain('sk-secret-key-123');
    expect(file).not.toContain('ai.program');
    expect(file).not.toContain('ai.port');
  });

  it('have names and usual ports as the design gives them', () => {
    expect(Object.values(PROGRAMS).map((p) => [p.id, p.name, p.defaultPort, p.kind])).toEqual([
      ['ollama', 'Ollama', 11434, 'ollama'],
      ['llama_cpp', 'llama.cpp', 9931, 'openai'],
      ['openai', 'Other program', 8080, 'openai'],
    ]);
    expect(PROGRAMS.ollama.modelsHint).toBeUndefined();
    expect(programName('llama_cpp')).toBe('llama.cpp');
    expect(programName('openai')).toBe('your AI program');
  });
});

describe('model names to show', () => {
  it.each([
    ['/home/me/models/qwen2.5-7b-instruct.gguf', 'qwen2.5-7b-instruct.gguf'],
    [String.raw`C:\models\gemma.gguf`, 'gemma.gguf'],
    ['../models/gemma', 'gemma'],
    ['models/gemma.gguf', 'gemma.gguf'],
    // Not paths: the first part says who made it.
    ['ggml-org/mxbai-embed-large-v1:F16', 'ggml-org/mxbai-embed-large-v1:F16'],
    ['qwen2.5:7b', 'qwen2.5:7b'],
    ['', ''],
  ])('%s → %s', (name, label) => expect(modelLabel(name)).toBe(label));
});

describe('switching program or port (design §2)', () => {
  it('clears the models and key, saves program and port, connects, then clears the index, in that order', async () => {
    const { repos } = await setup();
    await repos.settings.set('ai.model', 'qwen2.5:7b');
    await repos.settings.set('ai.embed_model', 'mxbai-embed-large:latest');
    await repos.settings.set('ai.api_key', 'old-key');
    const steps: string[] = [];
    const set = repos.settings.set.bind(repos.settings);
    vi.spyOn(repos.settings, 'set').mockImplementation(async (key, value) => {
      steps.push(`set ${key}`);
      return set(key, value);
    });
    const connect = vi.fn((s) =>
      steps.push(`connect ${s['ai.program']}:${s['ai.port']} key=${s['ai.api_key']}`),
    );
    const indexer = { clear: vi.fn(async () => void steps.push('clear index')) };

    await switchProgram(repos, indexer, { program: 'llama_cpp', port: 9931 }, connect);
    expect(steps).toEqual([
      'set ai.model',
      'set ai.embed_model',
      'set ai.api_key',
      'set ai.program',
      'set ai.port',
      'connect llama_cpp:9931 key=',
      'clear index',
    ]);
    expect(await repos.settings.getAll()).toMatchObject({
      'ai.model': '',
      'ai.embed_model': '',
      'ai.api_key': '',
      'ai.program': 'llama_cpp',
      'ai.port': 9931,
    });
  });

  it('rejects when clearing the index fails, so Settings can say so', async () => {
    const { repos } = await setup();
    const indexer = { clear: vi.fn(async () => Promise.reject(new Error('disk full'))) };
    await expect(switchProgram(repos, indexer, { program: 'openai', port: 8080 }, () => {})).rejects.toThrow(
      'disk full',
    );
    // The switch itself is saved: the next start uses the new program.
    expect(await repos.settings.get('ai.program')).toBe('openai');
  });

  it('a bad port changes no setting', async () => {
    const { repos } = await setup();
    await repos.settings.set('ai.model', 'qwen2.5:7b');
    const before = await repos.settings.getAll();
    const connect = vi.fn();
    const indexer = { clear: vi.fn(async () => {}) };
    await expect(switchProgram(repos, indexer, { program: 'openai', port: 80 }, connect)).rejects.toThrow();
    expect(connect).not.toHaveBeenCalled();
    expect(indexer.clear).not.toHaveBeenCalled();
    expect(await repos.settings.getAll()).toEqual(before);
  });
});

describe('query keys by program (design §2)', () => {
  it('one status key per program and port, all under the status prefix', () => {
    expect(aiKeys.statusFor('llama_cpp', 9931)).toEqual(['ai', 'status', 'llama_cpp', 9931]);
    expect(aiKeys.statusFor('ollama', 11434)).not.toEqual(aiKeys.statusFor('ollama', 11435));
    expect(aiKeys.statusFor('openai', 8080).slice(0, 2)).toEqual([...aiKeys.status]);
  });
});
