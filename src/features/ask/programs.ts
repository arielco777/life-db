import { DomainError } from '@/domain/errors';
import type { JournalIndexer } from '@/app/journalIndexer';
import type { Repositories } from '@/domain/repositories';
import type { AiProgram, Settings } from '@/domain/types';
import type { AiConnection, AiService } from '@/platform/PlatformService';

/** How Life DB talks to a program: Ollama's own interface, or the OpenAI-compatible one. */
export type ProgramKind = 'ollama' | 'openai';

export interface ProgramInfo {
  id: AiProgram;
  /** As shown in Settings and in every message naming the program (AI-22). */
  name: string;
  /** The port it usually listens on; every port can be changed (AI-20). */
  defaultPort: number;
  kind: ProgramKind;
  /** Where models come from, for programs Life DB can't download into (AI-23). */
  modelsHint?: string;
}

/** The AI programs Settings offers (V1.4.2 design §2), in the order shown. */
export const PROGRAMS: Record<AiProgram, ProgramInfo> = {
  ollama: { id: 'ollama', name: 'Ollama', defaultPort: 11434, kind: 'ollama' },
  llama_cpp: {
    id: 'llama_cpp',
    name: 'llama.cpp',
    // 8080 was its older default.
    defaultPort: 9931,
    kind: 'openai',
    modelsHint: 'Load or download models in llama.cpp.',
  },
  openai: {
    id: 'openai',
    name: 'Other program',
    defaultPort: 8080,
    kind: 'openai',
    modelsHint: 'Load or download models in your AI program.',
  },
};

/** The program's name for messages: "Other program" reads as "your AI program" there. */
export const programName = (program: AiProgram): string =>
  program === 'openai' ? 'your AI program' : PROGRAMS[program].name;

/**
 * A model's name to show: llama.cpp started with a file names the model by the file's whole path,
 * so only the file's name is shown. The full name is what's saved and sent. Names with a publisher
 * ("ggml-org/mxbai-embed-large-v1") aren't paths and stay whole.
 */
export const modelLabel = (name: string): string =>
  /^(?:[/\\~]|\.{1,2}[/\\]|[a-z]:[/\\])|\.gguf$/i.test(name) ? name.split(/[/\\]/).at(-1) || name : name;

/** AI-20: ports from 1024 to 65535; the address is always 127.0.0.1. */
export const validPort = (port: number): boolean => Number.isInteger(port) && port >= 1024 && port <= 65535;

/**
 * Switches to another program or port (AI-20, AI-25, design §2). Settings are saved one key at
 * a time, so the order matters: first the chosen models and the access key are cleared (they
 * belonged to the old program), then the program and port are saved, then `connect` points
 * the platform at the new program before anything can ask the old one, and last the search
 * index is dropped and rebuilt with the new settings. Models from different programs aren't
 * comparable. Rejects if any step fails, so Settings can say so.
 */
export async function switchProgram(
  repos: Pick<Repositories, 'settings'>,
  indexer: Pick<JournalIndexer, 'clear'>,
  to: { program: AiProgram; port: number },
  connect: (settings: Settings) => void,
): Promise<void> {
  // Checked first, so a bad port leaves every setting as it was.
  if (!validPort(to.port))
    throw new DomainError('validation', 'The port must be a number from 1024 to 65535.');
  const { settings } = repos;
  await settings.set('ai.model', '');
  await settings.set('ai.embed_model', '');
  await settings.set('ai.api_key', '');
  await settings.set('ai.program', to.program);
  await settings.set('ai.port', to.port);
  connect(await settings.getAll());
  await indexer.clear();
}

/** Where the settings say the AI program is (AI-20, AI-25). */
export const connectionOf = (settings: Settings): AiConnection => ({
  program: settings['ai.program'],
  port: settings['ai.port'],
  apiKey: settings['ai.api_key'],
});

/**
 * Points every later AI call at the program in `settings`. Cheap to repeat: only another program
 * or port cancels what's running (`AiService.setConnection`).
 */
export const connectAi = (ai: Pick<AiService, 'setConnection'>, settings: Settings): void =>
  ai.setConnection(connectionOf(settings));

/** For programs Life DB can't download into: the recommended model by its usual name (AI-23). */
export const RECOMMENDED_HINT = 'Life DB works best with Qwen2.5 7B Instruct.';
