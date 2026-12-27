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
    expect(calls).toEqual([{ cmd: 'ai_route', args: { model: 'm', messages, schema } }]);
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
