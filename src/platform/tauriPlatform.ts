import { getVersion } from '@tauri-apps/api/app';
import { Channel, invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import * as logger from '@tauri-apps/plugin-log';
import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener';
import { relaunch } from '@tauri-apps/plugin-process';
import { check } from '@tauri-apps/plugin-updater';
import {
  AiError,
  type AiConnection,
  type AiErrorKind,
  type AiService,
  type AiStatus,
  type AppInfo,
  type AvailableUpdate,
  type DataInfo,
  type ExportReadOutcome,
  type FoundAiProgram,
  type LockCheck,
  type LockKind,
  type PlatformService,
} from './PlatformService';
import { LATEST_SCHEMA_VERSION } from '@/data/sqlite';

/** Tauri rejects with the Rust error's message as a plain string; keep it as an Error's message. */
function call<T>(promise: Promise<T>): Promise<T> {
  return promise.catch((e: unknown) => {
    throw e instanceof Error ? e : new Error(String(e));
  });
}

/** The AI commands reject with `{ kind, message }`. */
function toAiError(e: unknown): AiError {
  if (e instanceof AiError) return e;
  if (typeof e === 'object' && e !== null && 'kind' in e && 'message' in e)
    return new AiError(e.kind as AiErrorKind, String(e.message));
  return new AiError('http', e instanceof Error ? e.message : String(e));
}

function callAi<T>(promise: Promise<T>): Promise<T> {
  return promise.catch((e: unknown) => {
    throw toAiError(e);
  });
}

/** Runs a streaming AI command that `signal` can cancel, passing on what its channel sends. */
async function streamAi<M, R>(
  command: string,
  args: Record<string, unknown>,
  onMessage: (message: M) => void,
  signal: AbortSignal,
): Promise<R> {
  if (signal.aborted) throw new AiError('cancelled');
  const requestId = crypto.randomUUID();
  const cancel = () => void invoke('ai_cancel', { requestId }).catch(() => {});
  const channel = new Channel<M>((message) => {
    // Cancelling again covers an abort that came before Rust had registered the request.
    if (signal.aborted) cancel();
    else onMessage(message);
  });
  signal.addEventListener('abort', cancel);
  try {
    const result = await callAi(invoke<R>(command, { ...args, requestId, channel }));
    if (signal.aborted) throw new AiError('cancelled');
    return result;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

/** Runs an AI command with one whole reply. Aborting rejects at once and cancels the request. */
async function abortable<R>(command: string, args: Record<string, unknown>, signal: AbortSignal): Promise<R> {
  if (signal.aborted) throw new AiError('cancelled');
  const requestId = crypto.randomUUID();
  const reply = callAi(invoke<R>(command, { ...args, requestId }));
  let onAbort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => {
      void invoke('ai_cancel', { requestId }).catch(() => {});
      reject(new AiError('cancelled'));
    };
    signal.addEventListener('abort', onAbort);
  });
  try {
    return await Promise.race([reply, aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/** Texts sent to the search model at a time, so one request stays short. */
const EMBED_GROUP = 16;

/** Sent with every AI command: Rust keeps no settings. */
let connection: AiConnection = { program: 'ollama', port: 11434, apiKey: '' };
/** The requests running on `connection`, to cancel when it changes. */
const onConnection = new Set<AbortController>();

/** Runs a request that ends when `signal` aborts or the connection changes. */
async function connected<T>(
  signal: AbortSignal | undefined,
  request: (signal: AbortSignal, connection: AiConnection) => Promise<T>,
): Promise<T> {
  if (signal?.aborted) throw new AiError('cancelled');
  const either = new AbortController();
  const abort = () => either.abort();
  signal?.addEventListener('abort', abort);
  onConnection.add(either);
  try {
    return await request(either.signal, connection);
  } finally {
    signal?.removeEventListener('abort', abort);
    onConnection.delete(either);
  }
}

const ai: AiService = {
  setConnection: (next) => {
    const moved = next.program !== connection.program || next.port !== connection.port;
    connection = { program: next.program, port: next.port, apiKey: next.apiKey };
    if (moved) for (const request of [...onConnection]) request.abort();
  },
  status: () => callAi(invoke<AiStatus>('ai_status', { connection })),
  check: (model, signal) =>
    connected(signal, async (either, to) =>
      to.program === 'ollama'
        ? 'ok'
        : (await abortable<boolean>('ai_check', { connection: to, model }, either))
          ? 'ok'
          : 'no_structured',
    ),
  findPrograms: () => callAi(invoke<FoundAiProgram[]>('ai_find_programs')),
  pull: (model, onProgress, signal) =>
    connected(signal, (either, to) =>
      streamAi<{ completed: number; total: number }, void>(
        'ai_pull',
        { connection: to, model },
        ({ completed, total }) => onProgress(total ? Math.min(completed / total, 1) : null),
        either,
      ),
    ),
  route: (model, messages, schema, signal) =>
    connected(signal, (either, to) =>
      abortable<string>('ai_route', { connection: to, model, messages, schema }, either),
    ),
  chat: (model, messages, onToken, caller) =>
    connected(caller, async (signal, to) => {
      let received = 0;
      let onReceived = () => {};
      const sent = await streamAi<string, number>(
        'ai_chat',
        { connection: to, model, messages },
        (token) => {
          received++;
          onToken(token);
          onReceived();
        },
        signal,
      );
      // The command's result can overtake the last tokens (see ai_chat).
      if (received < sent)
        await new Promise<void>((resolve, reject) => {
          onReceived = () => {
            if (received >= sent) resolve();
          };
          signal.addEventListener('abort', () => reject(new AiError('cancelled')), { once: true });
        });
    }),
  embed: (model, inputs, caller) =>
    connected(caller, async (signal, to) => {
      const vectors: number[][] = [];
      for (let i = 0; i < inputs.length; i += EMBED_GROUP) {
        const group = inputs.slice(i, i + EMBED_GROUP);
        vectors.push(
          ...(await abortable<number[][]>('ai_embed', { connection: to, model, inputs: group }, signal)),
        );
      }
      return vectors;
    }),
};

const isTestCopy = () => call(invoke<boolean>('app_is_test_copy'));

/** Desktop PlatformService over Tauri plugins and the Rust `db_*` commands. */
export const tauriPlatform: PlatformService = {
  pickSavePath: ({ title, defaultName, filters }) => call(save({ title, defaultPath: defaultName, filters })),
  pickOpenPath: ({ title, filters }) => call(open({ title, filters, multiple: false, directory: false })),
  pickFolder: (title) =>
    call(open({ title, multiple: false, directory: true })).then((p) => (typeof p === 'string' ? p : null)),
  writeExport: (path, text, password) => call(invoke<void>('export_write', { path, text, password })),
  readExport: (path, password) => call(invoke<ExportReadOutcome>('export_read', { path, password })),
  writeFolder: (parent, name, files) => call(invoke<string>('export_write_folder', { parent, name, files })),
  revealInFolder: (path) => call(revealItemInDir(path)),
  backupTo: (destPath) => call(invoke<void>('db_backup', { destPath })),
  safetyBackup: (label) => call(invoke<string>('db_backup_internal', { label })),
  autoBackup: (today, keepCount) => call(invoke<string | null>('db_auto_backup', { today, keepCount })),
  // Backups from a newer app (a higher schema version) are refused.
  restoreFrom: (srcPath) =>
    call(invoke<string>('db_restore', { srcPath, maxVersion: LATEST_SCHEMA_VERSION })),
  reloadApp: () => {
    window.location.hash = '#/';
    window.location.reload();
  },
  dataInfo: () => call(invoke<DataInfo>('db_info')),
  appInfo: async (): Promise<AppInfo> => ({
    version: await call(getVersion()),
    schemaVersion: LATEST_SCHEMA_VERSION,
    logFile: await call(invoke<string>('app_log_file')),
  }),
  openInBrowser: (url) => call(openUrl(url)),
  log: (level, message) => {
    // Never let logging itself throw into the caller.
    void logger[level](message).catch(() => {});
  },
  lockInfo: () => call(invoke<{ kind: LockKind | null }>('lock_info')),
  newRecoveryKey: () => call(invoke<string>('lock_new_recovery_key')),
  enableLock: (kind, secret) => call(invoke<void>('lock_enable', { kind, secret })),
  unlock: (proof) => call(invoke<LockCheck>('lock_unlock', { proof })),
  changeLock: (proof, kind, secret) => call(invoke<LockCheck>('lock_change', { proof, kind, secret })),
  replaceRecoveryKey: (proof) => call(invoke<LockCheck>('lock_replace_recovery', { proof })),
  disableLock: (proof) => call(invoke<LockCheck>('lock_disable', { proof })),
  lockNow: () => call(invoke<void>('lock_now')),
  isTestCopy,
  checkForUpdate: async (): Promise<AvailableUpdate | null> => {
    // The test copy has no updater (DIST-7).
    if (await isTestCopy().catch(() => false)) return null;
    const update = await call(check());
    if (!update) return null;
    return {
      version: update.version,
      notes: update.body ?? '',
      install: (onProgress) => {
        let total: number | undefined;
        let done = 0;
        return call(
          update.downloadAndInstall((e) => {
            if (e.event === 'Started') total = e.data.contentLength;
            if (e.event === 'Progress') done += e.data.chunkLength;
            onProgress?.(e.event === 'Finished' ? 1 : total ? Math.min(done / total, 1) : null);
          }),
        );
      },
    };
  },
  restartApp: () => call(relaunch()),
  ai,
};
