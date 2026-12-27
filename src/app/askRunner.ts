import type { AiOption, AiSource, UUID } from '@/domain/types';

/**
 * The ask pipeline (V1.4.0 design §4.7): a plain object created once beside the query client,
 * so an answer keeps streaming and is saved when the Ask page isn't open. The page reads it
 * with `useSyncExternalStore` (`AskRunnerProvider.tsx`).
 */

/** The progress steps (AI-6). */
export type AskStep = 'understanding' | 'looking' | 'writing';

export const STEP_TEXT: Record<AskStep, string> = {
  understanding: 'Understanding your question…',
  looking: 'Looking at your data…',
  writing: 'Writing…',
};

/** The run in progress: only in memory until it's saved with `finishMessage`. */
export interface AskRun {
  chatId: UUID;
  /** The user message just saved. */
  question: string;
  step: AskStep;
  /** The answer streamed so far, with citations cleaned as it grows (citations.ts, streaming). */
  text: string;
  /**
   * Every numbered source given to the model, facts first, then journal excerpts, so `[n]`
   * matches during the run. Once saved, facts are in `message.sources` and excerpts only in
   * `message.excerpts` (they're cleared there when the entry is deleted or kept, AI-16).
   * Empty until the step is 'writing'.
   */
  sources: AiSource[];
}

export interface AskSnapshot {
  run: AskRun | null;
}

export interface AskRunner {
  /**
   * Saves the question, creating the chat when `chatId` is null, and runs it. Resolves with the
   * chat's ID once the question is saved; rejects if a run is already going (one at a time).
   */
  ask(chatId: UUID | null, question: string): Promise<UUID>;
  /**
   * A clarify message's button (AI-9): saves the option's label as the user's reply, then runs
   * the question with that record.
   */
  choose(chatId: UUID, clarifyMessageId: UUID, option: AiOption): Promise<void>;
  /**
   * *Try again* (AI-13) on an error, notice or stopped answer: answers that message's question
   * again. The earlier message stays; the new answer comes after it.
   */
  retry(chatId: UUID, messageId: UUID): Promise<void>;
  /** *Stop* (AI-6): the part written so far is saved as `stopped`. */
  stop(): void;
  subscribe(listener: () => void): () => void;
  getSnapshot(): AskSnapshot;
}

// ───────── Texts the runner saves (AI-10, AI-13, AI-14) ─────────

/** A question that fits no type (AI-10). */
export const CANT_ANSWER_TEXT =
  'I can’t answer that from your data yet. I can tell you about your habits, what changed, connections, goals, money, a day or period, or your journal.';

/** A journal question while journal access is off (AI-14); shown with *Open settings*. */
export const JOURNAL_OFF_TEXT = 'I can’t read your journal right now. You can let me in Settings → AI.';

/** AI-13's errors, by `AiError.kind` and for a route the model got wrong twice. */
export const ERROR_TEXT = {
  unreachable: 'Couldn’t reach Ollama. Is it still running?',
  not_understood: 'I didn’t understand that question. Try asking it another way.',
  timeout: 'The model is taking too long. A smaller model may be faster.',
} as const;
