import type { AiProgram } from '@/domain/types';
import type { AiModel, AiStatus } from '@/platform/PlatformService';

/** The first Ollama version with structured outputs (design §3.1). */
export const MIN_OLLAMA_VERSION = '0.5.0';

/** The one status the AI tab and Ask show (AI-2), before their own wording. */
export type AiState =
  /** The companion is turned off, so the program isn't asked. */
  | { kind: 'off' }
  | { kind: 'checking' }
  /** Nothing answers on the port (for Ollama: Ollama isn't running). */
  | { kind: 'no_ollama' }
  /** Ollama only. */
  | { kind: 'too_old'; version: string }
  /** It runs, but is still loading a model (AI-22); not a failure. */
  | { kind: 'loading' }
  /** It runs, but wants an access key (AI-25). */
  | { kind: 'needs_key' }
  | { kind: 'no_model' }
  /** It offers chat models, but Life DB won't pick one by itself (AI-23). */
  | { kind: 'choose' }
  | { kind: 'model_missing'; model: string }
  /** The model was checked and can't give structured answers (AI-22). */
  | { kind: 'no_structured'; model: string }
  | { kind: 'ready'; model: string };

/** Compares major.minor.patch; a pre-release counts as its release (0.5.0-rc1 is 0.5.0). */
function isOlder(version: string, than: string): boolean {
  const parse = (v: string) => /^v?(\d+)\.(\d+)\.(\d+)/.exec(v)?.slice(1).map(Number);
  const a = parse(version);
  const b = parse(than)!;
  // An unknown format is most likely newer than this app.
  if (!a) return false;
  const i = a.findIndex((n, at) => n !== b[at]);
  return i >= 0 && a[i]! < b[i]!;
}

/** The models that can answer; Ollama may also have embedding models, which can't. */
export const chatModels = (status: AiStatus): AiModel[] => status.models.filter((m) => m.kind === 'chat');

/**
 * The model Life DB may choose by itself when none is chosen (AI-23): Ollama's first chat model;
 * llama.cpp's only one, unless it says it isn't loaded (in router mode its list covers every
 * cached model); never one of another program's, whose list may name models it hasn't loaded.
 */
export function modelToChoose(program: AiProgram, models: AiModel[]): AiModel | null {
  if (program === 'ollama') return models[0] ?? null;
  if (program === 'llama_cpp' && models.length === 1 && models[0]!.loaded !== false) return models[0]!;
  return null;
}

/**
 * The status rules (V1.4.0 design §3.3, V1.4.2 AI-22). With no model chosen yet, the one
 * `modelToChoose` gives is used; without one, the user chooses (`no_model` names no model then,
 * but the list shows).
 */
export function aiState(status: AiStatus, chosen: string, program: AiProgram = 'ollama'): AiState {
  if (!status.running) return { kind: 'no_ollama' };
  if (status.needsKey) return { kind: 'needs_key' };
  // While it loads, its list may be empty or not answer yet (llama.cpp's 503).
  if (status.loading) return { kind: 'loading' };
  if (program === 'ollama' && isOlder(status.version ?? '', MIN_OLLAMA_VERSION))
    return { kind: 'too_old', version: status.version! };
  const models = chatModels(status);
  if (!models.length) return { kind: 'no_model' };
  const model = chosen || modelToChoose(program, models)?.name;
  if (!model) return { kind: 'choose' };
  if (!models.some((m) => m.name === model)) return { kind: 'model_missing', model };
  return { kind: 'ready', model };
}

/** The models that can turn text into vectors, for searching by meaning (SEM-1). */
export const searchModels = (status: AiStatus): AiModel[] =>
  status.models.filter((m) => m.kind === 'embedding');

/** Whether searching by meaning has a model (design §3); Ollama itself is `aiState`'s part. */
export type SearchModelState =
  | { kind: 'no_model' }
  | { kind: 'model_missing'; model: string }
  | { kind: 'ready'; model: string; digest: string };

/** Unlike the chat model, none is used until one is chosen: it would start reading the journal. */
export function searchModelState(status: AiStatus, chosen: string): SearchModelState {
  if (!chosen) return { kind: 'no_model' };
  const model = searchModels(status).find((m) => m.name === chosen);
  if (!model) return { kind: 'model_missing', model: chosen };
  return { kind: 'ready', model: model.name, digest: model.digest };
}
