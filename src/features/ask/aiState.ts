import type { AiModel, AiStatus } from '@/platform/PlatformService';

/** The first Ollama version with structured outputs (design §3.1). */
export const MIN_OLLAMA_VERSION = '0.5.0';

/** The one status the AI tab and Ask show (AI-2), before their own wording. */
export type AiState =
  /** The companion is turned off, so Ollama isn't asked. */
  | { kind: 'off' }
  | { kind: 'checking' }
  | { kind: 'no_ollama' }
  | { kind: 'too_old'; version: string }
  | { kind: 'no_model' }
  | { kind: 'model_missing'; model: string }
  | { kind: 'ready'; model: string };

/** Compares major.minor.patch; a pre-release counts as its release (0.5.0-rc1 is 0.5.0). */
export function isOlder(version: string, than: string): boolean {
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

/** The status rules (design §3.3). With no model chosen yet, the first chat model is used. */
export function aiState(status: AiStatus, chosen: string): AiState {
  if (!status.running) return { kind: 'no_ollama' };
  if (isOlder(status.version ?? '', MIN_OLLAMA_VERSION)) return { kind: 'too_old', version: status.version! };
  const models = chatModels(status);
  const first = models[0];
  if (!first) return { kind: 'no_model' };
  const model = chosen || first.name;
  if (!models.some((m) => m.name === model)) return { kind: 'model_missing', model };
  return { kind: 'ready', model };
}
