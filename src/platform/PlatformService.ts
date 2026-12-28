import type { AiChatMessage } from '@/domain/types';

/** Where the database lives and how big it is (EXP-7). */
export interface DataInfo {
  /** Full path of the database file. */
  path: string;
  sizeBytes: number;
  /** Folder of automatic, pre-migration and pre-restore backups. */
  backupsDir: string;
  /** Set when the device key is kept in this file instead of the system keychain (SEC-2). */
  keyFile: string | null;
  /** Date of the newest automatic backup, or null if there is none yet (EXP-6). */
  lastAutoBackup: string | null;
}

/** About the installed app (DIST-4, DIST-6). */
export interface AppInfo {
  version: string;
  /** The newest data (schema) version this app knows. */
  schemaVersion: number;
  /** The current log file. */
  logFile: string;
}

/** A newer version on the update server (DIST-2). */
export interface AvailableUpdate {
  version: string;
  /** Release notes (Markdown), '' if none. */
  notes: string;
  /**
   * Downloads, verifies the signature and installs the update. `onProgress` gets 0–1, or
   * null while the size is unknown. The app must restart afterwards (`restartApp`).
   */
  install(onProgress?: (fraction: number | null) => void): Promise<void>;
}

export type LogLevel = 'error' | 'warn' | 'info';

export interface FileDialogOptions {
  title: string;
  filters: { name: string; extensions: string[] }[];
}

export interface SaveFileOptions extends FileDialogOptions {
  defaultName: string;
}

/** What reading an export file found (IMP-1). */
export type ExportReadOutcome =
  | { state: 'ok'; text: string }
  | { state: 'needs_password' }
  | { state: 'wrong_password' }
  | { state: 'not_life_db' };

export type LockKind = 'pin' | 'password';
/** What proves it's the user: the lock's PIN or password, or the recovery key (LOCK-5). */
export type LockProof = { secret: string } | { recoveryKey: string };
/**
 * Result of checking a proof. `wrong`: not it, and `retryAfterMs` before the next try
 * (0 = now). `wait`: too many wrong tries, so it wasn't checked (LOCK-3).
 */
export type LockCheck =
  { state: 'ok' } | { state: 'wrong'; retryAfterMs: number } | { state: 'wait'; retryAfterMs: number };

/** One file of a folder export (EXP-3). `name` is a single, portable file name. */
export interface ExportFolderFile {
  name: string;
  text: string;
}

/** The AI programs the companion can use (AI-20): `openai` is any other OpenAI-compatible one. */
export type AiProgram = 'ollama' | 'llama_cpp' | 'openai';

/** Where the chosen AI program listens on this computer (AI-20, AI-25). */
export interface AiConnection {
  program: AiProgram;
  port: number;
  /** '' for none. Never sent to Ollama, logged, or put in an error. */
  apiKey: string;
}

/** A program that answered on one of the usual ports (AI-21). */
export interface FoundAiProgram {
  program: AiProgram;
  port: number;
  /** It asked for an access key. */
  needsKey: boolean;
}

/** A model the AI program has (AI-3, AI-23). */
export interface AiModel {
  name: string;
  sizeBytes: number;
  /** What it's for: only chat models can answer questions. */
  kind: 'chat' | 'embedding';
  /**
   * The model's identity: it changes when the model is replaced under the same name (SEM-3).
   * Ollama's digest, or made from the details another program reports; '' while it reports none.
   */
  digest: string;
  /** Whether it's in memory, when the program says so (AI-23). */
  loaded?: boolean;
}

/** What asking the AI program for its state found (AI-2, AI-22). */
export interface AiStatus {
  running: boolean;
  /** Ollama only, while it runs. */
  version?: string;
  /** It runs, but wants an access key (AI-25); then there are no models. */
  needsKey?: boolean;
  /** It runs, but is still loading a model. */
  loading?: boolean;
  models: AiModel[];
}

export type AiErrorKind =
  | 'unreachable'
  | 'timeout'
  | 'model_missing'
  | 'http'
  | 'cancelled'
  /** The access key is missing or wrong (AI-25). */
  | 'needs_key'
  /** The program is still loading a model. */
  | 'loading'
  /** The program or model can't answer in the shape of a schema (AI-22). */
  | 'no_structured';

/** Why a model request failed; `kind` picks the message to show (AI-13). */
export class AiError extends Error {
  override name = 'AiError';
  readonly kind: AiErrorKind;
  constructor(kind: AiErrorKind, message: string = kind) {
    super(message);
    this.kind = kind;
  }
}

/** The language model on this computer (V1.4.0 design §3.2). Every call rejects with an `AiError`. */
export interface AiService {
  /**
   * Which program every later call goes to; Ollama on its usual port until this is called.
   * Another program or port cancels the requests still running, so no late answer from the old
   * one is used. A new access key alone doesn't.
   */
  setConnection(connection: AiConnection): void;
  /** Whether the program runs, and its models. Not running is a result, not a rejection. */
  status(): Promise<AiStatus>;
  /**
   * Whether a model can answer in the shape of a schema (AI-22). It may have to load the model,
   * so only the pages that show the status ask. Always 'ok' for Ollama, without asking.
   */
  check(model: string, signal?: AbortSignal): Promise<'ok' | 'no_structured'>;
  /** Looks for AI programs on the usual ports, once, without an access key (AI-21). */
  findPrograms(): Promise<FoundAiProgram[]>;
  /** Downloads a model; Ollama only. `onProgress` gets 0–1, or null while the size is unknown. */
  pull(model: string, onProgress: (fraction: number | null) => void, signal: AbortSignal): Promise<void>;
  /**
   * One whole reply in the shape of a JSON schema, as the model wrote it. Aborting rejects at
   * once, without waiting for the model.
   */
  route(model: string, messages: AiChatMessage[], schema: object, signal?: AbortSignal): Promise<string>;
  /** Streams an answer; every token has been given to `onToken` when it resolves. */
  chat(
    model: string,
    messages: AiChatMessage[],
    onToken: (token: string) => void,
    signal: AbortSignal,
  ): Promise<void>;
  /**
   * A vector for each text, in the same order and all of the same length (SEM-1). Aborting
   * rejects at once, without waiting for the model.
   */
  embed(model: string, inputs: string[], signal: AbortSignal): Promise<number[][]>;
}

/**
 * Everything the UI needs from the device beyond the database's rows (FC-4): native file
 * dialogs, the file manager, and copying or replacing the database file. Desktop uses the
 * Tauri implementation; tests use a fake; a mobile build swaps in its own.
 */
export interface PlatformService {
  /** Asks the user where to save a file. Resolves to the chosen path, or null if cancelled. */
  pickSavePath(options: SaveFileOptions): Promise<string | null>;
  /** Asks the user to choose one file. Resolves to its path, or null if cancelled. */
  pickOpenPath(options: FileDialogOptions): Promise<string | null>;
  /** Asks the user to choose a folder. Resolves to its path, or null if cancelled. */
  pickFolder(title: string): Promise<string | null>;
  /**
   * Writes an export file, replacing `path` only once the whole file is written. With a
   * password, the file is encrypted (EXP-8); the password is never stored or logged.
   */
  writeExport(path: string, text: string, password?: string): Promise<void>;
  /** Reads an export file, decrypting it with `password` if it is protected (IMP-1). */
  readExport(path: string, password?: string): Promise<ExportReadOutcome>;
  /**
   * Creates a new folder `name` inside `parent` (`name (2)`… if taken) and writes the
   * files into it, never overwriting anything (EXP-3). Resolves to the folder's path.
   */
  writeFolder(parent: string, name: string, files: ExportFolderFile[]): Promise<string>;
  /** Opens the system file manager with this file selected. */
  revealInFolder(path: string): Promise<void>;
  /**
   * Saves a copy of the database in the backups folder as `<label>-<time>.lifedb`, never
   * pruned (e.g. `pre-import`, IMP-5). Resolves to its path, for undoing with `restoreFrom`.
   */
  safetyBackup(label: string): Promise<string>;
  /** Writes a consistent, encrypted copy of the database to `path` (EXP-4). */
  backupTo(path: string): Promise<void>;
  /**
   * The day's automatic backup, if it isn't there yet, then prunes to `keepCount` (EXP-6).
   * Resolves to the new file's path, or null if today's backup already existed.
   */
  autoBackup(today: string, keepCount: number): Promise<string | null>;
  /**
   * Replaces all data with the backup at `path` (EXP-5). Rejects with a message for the
   * user if the file isn't a backup from this device, is damaged, or is from a newer app
   * version. Resolves to where the replaced data was saved. The app must reload afterwards.
   */
  restoreFrom(path: string): Promise<string>;
  /** Starts the app again from the daily view, e.g. after a restore. */
  reloadApp(): void;
  dataInfo(): Promise<DataInfo>;
  appInfo(): Promise<AppInfo>;
  /** Opens a web page in the user's browser (only the addresses in the opener capability are allowed). */
  openInBrowser(url: string): Promise<void>;
  /**
   * Writes one line to the local log file (DIST-6). Callers must keep user content out
   * (SEC-3); `src/app/diagnostics.ts` does that for errors.
   */
  log(level: LogLevel, message: string): void;
  // ───────── app lock (LOCK) ─────────
  /** Whether the app lock is on, and with a PIN or a password. */
  lockInfo(): Promise<{ kind: LockKind | null }>;
  /**
   * A new recovery key to show the user (LOCK-4). It takes effect with the next
   * `enableLock` or `replaceRecoveryKey`.
   */
  newRecoveryKey(): Promise<string>;
  /** Turns the lock on with the recovery key last shown (LOCK-1, LOCK-2). */
  enableLock(kind: LockKind, secret: string): Promise<void>;
  /** Unlocks at startup and opens the database (LOCK-3, LOCK-5). */
  unlock(proof: LockProof): Promise<LockCheck>;
  /** A new PIN or password (LOCK-5, LOCK-6). */
  changeLock(proof: LockProof, kind: LockKind, secret: string): Promise<LockCheck>;
  /** Replaces the recovery key with the one last shown (LOCK-4). */
  replaceRecoveryKey(proof: LockProof): Promise<LockCheck>;
  /** Turns the lock off (LOCK-6). */
  disableLock(proof: LockProof): Promise<LockCheck>;
  /** Closes the database and forgets the key; reload the app afterwards (LOCK-7). */
  lockNow(): Promise<void>;
  /** Whether this is the developers' test copy, with its own data and key (DIST-7). */
  isTestCopy(): Promise<boolean>;
  /** Asks the update server for a newer version (DIST-2). Null when up to date, and in the test copy. */
  checkForUpdate(): Promise<AvailableUpdate | null>;
  /** Restarts the app, e.g. into an installed update. */
  restartApp(): Promise<void>;
  /** The AI companion's model. */
  ai: AiService;
}
