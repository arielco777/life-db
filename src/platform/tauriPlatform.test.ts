// @vitest-environment jsdom
import type { Channel } from '@tauri-apps/api/core';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { AiError } from './PlatformService';
import { tauriPlatform } from './tauriPlatform';

const { ai } = tauriPlatform;
const messages = [{ role: 'user' as const, content: 'Hi' }];
type Args = Record<string, unknown> & { requestId: string; channel: Channel<unknown> };

/** Answers IPC calls with `handler`, and lists them. */
function ipc(handler: (cmd: string, args: Args) => unknown) {
  const calls: { cmd: string; args: Args }[] = [];
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: args as Args });
    return handler(cmd, args as Args);
  });
  return calls;
}

describe('tauriPlatform.ai', () => {
  afterEach(clearMocks);

  it('route passes everything through and returns the raw text', async () => {
    const calls = ipc(() => ' {"type":"none"}');
    const schema = { type: 'object' };
    expect(await ai.route('m', messages, schema)).toBe(' {"type":"none"}');
    expect(calls).toEqual([
      { cmd: 'ai_route', args: { model: 'm', messages, schema, requestId: expect.any(String) } },
    ]);
  });

  it('aborting a route cancels it in Rust and rejects without waiting for the reply', async () => {
    const abort = new AbortController();
    const calls = ipc((cmd) => (cmd === 'ai_route' ? new Promise(() => {}) : null));
    const reply = ai.route('m', messages, {}, abort.signal);
    abort.abort();
    await expect(reply).rejects.toMatchObject({ name: 'AiError', kind: 'cancelled' });
    expect(calls.map((c) => c.cmd)).toEqual(['ai_route', 'ai_cancel']);
    expect(calls[1]!.args.requestId).toBe(calls[0]!.args.requestId);

    await expect(ai.route('m', messages, {}, abort.signal)).rejects.toMatchObject({ kind: 'cancelled' });
    expect(calls).toHaveLength(2);
  });

  it('a route that is done can no longer be cancelled', async () => {
    const abort = new AbortController();
    const calls = ipc(() => '{}');
    expect(await ai.route('m', messages, {}, abort.signal)).toBe('{}');
    abort.abort();
    expect(calls).toHaveLength(1);
  });

  it('chat waits for tokens that arrive after the result', async () => {
    ipc((_cmd, { channel }) => {
      channel.onmessage('Hello ');
      setTimeout(() => channel.onmessage('there'), 20);
      return 2;
    });
    const tokens: string[] = [];
    await ai.chat('m', messages, (t) => tokens.push(t), new AbortController().signal);
    expect(tokens).toEqual(['Hello ', 'there']);
  });

  it('aborting cancels the request in Rust and stops the tokens', async () => {
    const abort = new AbortController();
    let fail: (e: unknown) => void = () => {};
    const calls = ipc((cmd, { channel }) => {
      if (cmd === 'ai_cancel') return fail({ kind: 'cancelled', message: 'cancelled' });
      return new Promise((_, reject) => {
        fail = reject;
        channel.onmessage('one');
        abort.abort();
        channel.onmessage('two');
      });
    });
    const tokens: string[] = [];
    const e = await ai.chat('m', messages, (t) => tokens.push(t), abort.signal).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AiError);
    expect(e).toMatchObject({ kind: 'cancelled' });
    expect(tokens).toEqual(['one']);
    const [chat, cancel] = calls;
    expect(cancel).toMatchObject({ cmd: 'ai_cancel', args: { requestId: chat!.args.requestId } });
  });

  it('sends nothing when already aborted', async () => {
    const calls = ipc(() => 0);
    await expect(ai.pull('m', () => {}, AbortSignal.abort())).rejects.toMatchObject({ kind: 'cancelled' });
    expect(calls).toEqual([]);
  });

  it('pull reports a fraction', async () => {
    ipc((_cmd, { channel }) => {
      channel.onmessage({ completed: 0, total: 0 });
      channel.onmessage({ completed: 50, total: 200 });
      return null;
    });
    const seen: (number | null)[] = [];
    await ai.pull('m', (f) => seen.push(f), new AbortController().signal);
    expect(seen).toEqual([null, 0.25]);
  });

  it('embed sends 16 texts at a time and keeps their order (SEM-1)', async () => {
    const inputs = Array.from({ length: 35 }, (_, i) => `text ${i}`);
    const calls = ipc((_cmd, args) => (args.inputs as string[]).map((t) => [Number(t.slice(5)), 1]));
    const vectors = await ai.embed('e', inputs, new AbortController().signal);
    expect(vectors).toEqual(inputs.map((_, i) => [i, 1]));
    expect(calls.map((c) => [c.cmd, (c.args.inputs as string[]).length])).toEqual([
      ['ai_embed', 16],
      ['ai_embed', 16],
      ['ai_embed', 3],
    ]);
    expect(new Set(calls.map((c) => c.args.requestId)).size).toBe(3);

    expect(await ai.embed('e', [], new AbortController().signal)).toEqual([]);
    expect(calls).toHaveLength(3);
  });

  it('aborting an embed cancels the group under way and sends no more', async () => {
    const abort = new AbortController();
    const calls = ipc((cmd, args) => {
      if (cmd === 'ai_cancel') return null;
      if (calls.length === 1) return (args.inputs as string[]).map(() => [1]);
      queueMicrotask(() => abort.abort());
      return new Promise(() => {});
    });
    const inputs = Array.from({ length: 40 }, () => 'text');
    await expect(ai.embed('e', inputs, abort.signal)).rejects.toMatchObject({ kind: 'cancelled' });
    expect(calls.map((c) => c.cmd)).toEqual(['ai_embed', 'ai_embed', 'ai_cancel']);
    expect(calls[2]!.args.requestId).toBe(calls[1]!.args.requestId);
  });

  it("keeps Rust's error kind, and calls anything else http", async () => {
    ipc(() => Promise.reject({ kind: 'model_missing', message: 'model "m" not found' }));
    await expect(ai.route('m', messages, {})).rejects.toMatchObject({
      name: 'AiError',
      kind: 'model_missing',
      message: 'model "m" not found',
    });
    clearMocks();
    ipc(() => Promise.reject('invalid args'));
    await expect(ai.status()).rejects.toMatchObject({ kind: 'http', message: 'invalid args' });
  });
});
