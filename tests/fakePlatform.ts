import { vi } from 'vitest';
import type { AiChatMessage } from '@/domain/types';
import {
  AiError,
  type AiConnection,
  type AiService,
  type AiStatus,
  type AvailableUpdate,
  type DataInfo,
  type FoundAiProgram,
  type ExportFolderFile,
  type ExportReadOutcome,
  type LockCheck,
  type LockKind,
  type LockProof,
  type LogLevel,
  type FileDialogOptions,
  type PlatformService,
  type SaveFileOptions,
} from '@/platform/PlatformService';

/**
 * In-memory PlatformService for component tests. Set `nextSavePath` / `nextOpenPath` to
 * what the next dialog "returns" (null, the default, means the user cancels). Every call
 * is recorded on the vi.fn mocks, and `backups` lists the paths written.
 */
export function fakePlatform(info: Partial<DataInfo> = {}) {
  const state = {
    nextSavePath: null as string | null,
    nextOpenPath: null as string | null,
    /** Whether the app says it's the test copy (DIST-7). */
    testCopy: false,
    /** What the next update check finds. */
    nextUpdate: null as AvailableUpdate | null,
    backups: [] as string[],
    /** What the next folder dialog "returns" (null = cancelled). */
    nextFolder: null as string | null,
    /** Export files written, by path; `password` is set for protected ones. */
    exports: new Map<string, { text: string; password?: string }>(),
    /** Folder exports written: the folder's path and its files. */
    folders: [] as { path: string; files: ExportFolderFile[] }[],
    /** The app lock, if on. Wrong proofs count up; from the 5th, each asks for a 30 s wait. */
    lock: null as { kind: LockKind; secret: string; recoveryKey: string } | null,
    pendingRecoveryKey: null as string | null,
    wrongProofs: 0,
    /** What `ai.status` answers; Ollama isn't running by default. */
    aiStatus: { running: false, models: [] } as AiStatus,
    /** What `ai.setConnection` set last; null until it's called. */
    aiConnection: null as AiConnection | null,
    /** Models whose `ai.check` fails: they can't answer in the shape of a schema. */
    aiUnstructured: new Set<string>(),
    /** What `ai.findPrograms` finds. */
    aiFound: [] as FoundAiProgram[],
    /** What the next `ai.route` calls return, in order; `{"type":"none"}` when empty. */
    aiRoutes: [] as string[],
    /** What the next `ai.chat` calls stream, word by word, in order; nothing when empty. */
    aiAnswers: [] as string[],
    /**
     * What texts mean to the fake search model: any text containing the key gets this vector,
     * so texts without a shared word can be made similar. Any other text is similar only to
     * itself.
     */
    aiVectors: new Map<string, number[]>(),
    /** How long its vectors are: another length is another model. */
    aiDims: 512,
    /** When set, the next route, chat, embed or pull rejects with it. */
    aiError: null as AiError | null,
    /** Everything sent to the model, whole (NFR-52, NFR-53). */
    aiRequests: [] as { op: 'route' | 'chat'; model: string; messages: AiChatMessage[] }[],
    /** Every text sent to the search model, with its prefix (SEM-8, NFR-57). */
    aiEmbeds: [] as { model: string; inputs: string[] }[],
  };
  const failAi = () => {
    const e = state.aiError;
    state.aiError = null;
    if (e) throw e;
  };
  const stopIfAborted = (signal: AbortSignal) => {
    if (signal.aborted) throw new AiError('cancelled');
  };
  /** Set vectors use the first dimensions; every other text gets one of its own after them. */
  const OWN_FROM = 16;
  const ownDimension = new Map<string, number>();
  const vectorOf = (text: string): number[] => {
    const vector = new Array<number>(state.aiDims).fill(0);
    const set = [...state.aiVectors].find(([key]) => text.includes(key))?.[1];
    if (set) {
      if (set.length > OWN_FROM) throw new Error(`Set vectors have at most ${OWN_FROM} numbers`);
      set.forEach((x, i) => (vector[i] = x));
      return vector;
    }
    if (!ownDimension.has(text))
      ownDimension.set(text, OWN_FROM + (ownDimension.size % (state.aiDims - OWN_FROM)));
    vector[ownDimension.get(text)! % state.aiDims] = 1;
    return vector;
  };
  const ai = {
    setConnection: vi.fn((connection: AiConnection) => {
      state.aiConnection = { ...connection };
    }),
    check: vi.fn(async (model: string, signal?: AbortSignal): Promise<'ok' | 'no_structured'> => {
      failAi();
      await Promise.resolve();
      if (signal) stopIfAborted(signal);
      return state.aiUnstructured.has(model) ? 'no_structured' : 'ok';
    }),
    findPrograms: vi.fn(async (): Promise<FoundAiProgram[]> => state.aiFound),
    status: vi.fn(async (): Promise<AiStatus> => state.aiStatus),
    /** Reports half, then adds the model to `aiStatus`. */
    pull: vi.fn(async (model: string, onProgress: (f: number | null) => void, signal: AbortSignal) => {
      failAi();
      for (const f of [null, 0.5, 1]) {
        await Promise.resolve();
        stopIfAborted(signal);
        onProgress(f);
      }
      const models = [
        ...state.aiStatus.models,
        {
          name: model,
          sizeBytes: 1_900_000_000,
          kind: model.includes('embed') ? ('embedding' as const) : ('chat' as const),
          digest: `sha-${model}`,
        },
      ];
      state.aiStatus = { ...state.aiStatus, models };
    }),
    route: vi.fn(
      async (
        model: string,
        messages: AiChatMessage[],
        _schema: object,
        signal?: AbortSignal,
      ): Promise<string> => {
        if (signal) stopIfAborted(signal);
        state.aiRequests.push({ op: 'route', model, messages: structuredClone(messages) });
        failAi();
        const reply = state.aiRoutes.shift() ?? '{"type":"none"}';
        // The model takes a moment, so a test can abort in between.
        await Promise.resolve();
        if (signal) stopIfAborted(signal);
        return reply;
      },
    ),
    chat: vi.fn(
      async (
        model: string,
        messages: AiChatMessage[],
        onToken: (token: string) => void,
        signal: AbortSignal,
      ): Promise<void> => {
        state.aiRequests.push({ op: 'chat', model, messages: structuredClone(messages) });
        failAi();
        for (const token of (state.aiAnswers.shift() ?? '').split(/(?<= )/)) {
          await Promise.resolve();
          stopIfAborted(signal);
          if (token) onToken(token);
        }
        stopIfAborted(signal);
      },
    ),
    embed: vi.fn(async (model: string, inputs: string[], signal: AbortSignal): Promise<number[][]> => {
      stopIfAborted(signal);
      state.aiEmbeds.push({ model, inputs: [...inputs] });
      failAi();
      // The model takes a moment, so a test can abort in between.
      await Promise.resolve();
      stopIfAborted(signal);
      return inputs.map(vectorOf);
    }),
  } satisfies AiService;
  const recoveryKeys = ['7KQ2-M9XD-4TPA-WC81-HN3E-ZR6V', 'B3NW-8XTQ-2RJC-5MZE-9VKH-0PGD'];
  const checkProof = (proof: LockProof): LockCheck => {
    const l = state.lock;
    const ok =
      !!l &&
      ('secret' in proof
        ? proof.secret === l.secret
        : proof.recoveryKey.toUpperCase().replace(/[\s-]/g, '') === l.recoveryKey.replace(/-/g, ''));
    if (ok) {
      state.wrongProofs = 0;
      return { state: 'ok' };
    }
    state.wrongProofs++;
    return { state: 'wrong', retryAfterMs: state.wrongProofs >= 5 ? 30_000 : 0 };
  };
  const service = {
    pickSavePath: vi.fn(async (_options: SaveFileOptions): Promise<string | null> => state.nextSavePath),
    pickOpenPath: vi.fn(async (_options: FileDialogOptions): Promise<string | null> => state.nextOpenPath),
    pickFolder: vi.fn(async (_title: string): Promise<string | null> => state.nextFolder),
    writeExport: vi.fn(async (path: string, text: string, password?: string): Promise<void> => {
      state.exports.set(path, { text, password });
    }),
    readExport: vi.fn(async (path: string, password?: string): Promise<ExportReadOutcome> => {
      const f = state.exports.get(path);
      if (!f) return { state: 'not_life_db' };
      if (f.password === undefined) return { state: 'ok', text: f.text };
      if (password === undefined) return { state: 'needs_password' };
      return password === f.password ? { state: 'ok', text: f.text } : { state: 'wrong_password' };
    }),
    writeFolder: vi.fn(async (parent: string, name: string, files: ExportFolderFile[]): Promise<string> => {
      const taken = (p: string) => state.folders.some((f) => f.path === p);
      let path = `${parent}/${name}`;
      for (let i = 2; taken(path); i++) path = `${parent}/${name} (${i})`;
      state.folders.push({ path, files });
      return path;
    }),
    revealInFolder: vi.fn(async (_path: string): Promise<void> => {}),
    backupTo: vi.fn(async (path: string): Promise<void> => {
      state.backups.push(path);
    }),
    safetyBackup: vi.fn(
      async (label: string): Promise<string> => `/home/me/.local/share/life-db/backups/${label}-1.lifedb`,
    ),
    autoBackup: vi.fn(async (_today: string, _keepCount: number): Promise<string | null> => null),
    restoreFrom: vi.fn(
      async (_path: string): Promise<string> => '/home/me/.local/share/life-db/backups/pre-restore-1.lifedb',
    ),
    reloadApp: vi.fn((): void => {}),
    appInfo: vi.fn(async () => ({
      version: '1.0.0',
      schemaVersion: 3,
      logFile: '/home/me/.local/share/life-db/logs/life-db.log',
    })),
    openInBrowser: vi.fn(async (_url: string): Promise<void> => {}),
    log: vi.fn((_level: LogLevel, _message: string): void => {}),
    lockInfo: vi.fn(async (): Promise<{ kind: LockKind | null }> => ({ kind: state.lock?.kind ?? null })),
    newRecoveryKey: vi.fn(async (): Promise<string> => {
      state.pendingRecoveryKey = recoveryKeys[state.lock ? 1 : 0]!;
      return state.pendingRecoveryKey;
    }),
    enableLock: vi.fn(async (kind: LockKind, secret: string): Promise<void> => {
      if (!state.pendingRecoveryKey) throw new Error('no recovery key was shown');
      state.lock = { kind, secret, recoveryKey: state.pendingRecoveryKey };
      state.pendingRecoveryKey = null;
    }),
    unlock: vi.fn(async (proof: LockProof): Promise<LockCheck> => checkProof(proof)),
    changeLock: vi.fn(async (proof: LockProof, kind: LockKind, secret: string): Promise<LockCheck> => {
      const r = checkProof(proof);
      if (r.state === 'ok') state.lock = { ...state.lock!, kind, secret };
      return r;
    }),
    replaceRecoveryKey: vi.fn(async (proof: LockProof): Promise<LockCheck> => {
      const r = checkProof(proof);
      if (r.state === 'ok') state.lock = { ...state.lock!, recoveryKey: state.pendingRecoveryKey! };
      return r;
    }),
    disableLock: vi.fn(async (proof: LockProof): Promise<LockCheck> => {
      const r = checkProof(proof);
      if (r.state === 'ok') state.lock = null;
      return r;
    }),
    lockNow: vi.fn(async (): Promise<void> => {}),
    isTestCopy: vi.fn(async (): Promise<boolean> => state.testCopy),
    checkForUpdate: vi.fn(async (): Promise<AvailableUpdate | null> => state.nextUpdate),
    restartApp: vi.fn(async (): Promise<void> => {}),
    ai,
    dataInfo: vi.fn(async (): Promise<DataInfo> => ({
      path: '/home/me/.local/share/life-db/life.db',
      sizeBytes: 2_516_582,
      backupsDir: '/home/me/.local/share/life-db/backups',
      keyFile: null,
      lastAutoBackup: '2026-08-14',
      ...info,
    })),
  } satisfies PlatformService;
  return Object.assign(state, service);
}

export type FakePlatform = ReturnType<typeof fakePlatform>;
