import type { AiState } from './aiState';
import { modelLabel, PROGRAMS } from './programs';
import type { AiProgram } from '@/domain/types';
import { useSettings } from '@/features/settings/hooks';
import { usePlatform } from '@/platform/PlatformProvider';
import { useToast } from '@/ui/Toast';

const OLLAMA_DOWNLOAD_URL = 'https://ollama.com/download';

/** The status in words, naming the chosen program (AI-2, AI-22). */
export function statusText(
  state: AiState,
  program: AiProgram = 'ollama',
  port = 11434,
  /** In Ask, Settings' fields aren't below. */
  inAsk = false,
): string {
  const below = inAsk ? 'in Settings → AI' : 'below';
  const ollama = program === 'ollama';
  // "Other program" reads as "Your AI program" at the start of a sentence.
  const name = program === 'openai' ? 'Your AI program' : PROGRAMS[program].name;
  const inName = program === 'openai' ? 'your AI program' : name;
  switch (state.kind) {
    case 'off':
      return 'The AI companion is off.';
    case 'checking':
      return `Looking for ${inName}…`;
    case 'no_ollama':
      return ollama
        ? "Ollama isn't running on this computer. Install it from ollama.com, start it, then check again."
        : program === 'llama_cpp'
          ? `Nothing is answering on port ${port}. Start llama.cpp's server, then check again.`
          : `Nothing is answering on port ${port}. Start your AI program's server, then check again.`;
    case 'too_old':
      return 'Your Ollama is too old for Life DB. Update it from ollama.com.';
    case 'no_model':
      return ollama
        ? 'Ollama is running but has no chat models yet.'
        : `${name} is running but offers no chat model. Load one, then check again.`;
    case 'loading':
      return `${name} is loading a model. Check again in a moment.`;
    case 'needs_key':
      return `${name} needs an access key. Add it ${below}.`;
    case 'choose':
      return `${name} is running. Choose a model ${below}.`;
    case 'no_structured':
      return "This model or program can't give the structured answers Life DB needs. Try another model, or Ollama.";
    case 'model_missing':
      return `${modelLabel(state.model)} isn't in ${inName} any more. Choose another model.`;
    case 'ready':
      return `${name} is running with ${modelLabel(state.model)}.`;
  }
}

/** The companion's status in words (AI-2), with Check again and, when it helps, Open ollama.com. */
export function AiStatusNote({
  state,
  checking,
  onCheckAgain,
  inAsk = false,
}: {
  state: AiState;
  checking: boolean;
  onCheckAgain: () => void;
  inAsk?: boolean;
}) {
  const platform = usePlatform();
  const toast = useToast();
  const settings = useSettings();
  const program = settings['ai.program'];
  const openSite = () =>
    void platform.openInBrowser(OLLAMA_DOWNLOAD_URL).catch((e: unknown) => toast.error(e));

  return (
    <div className="stack">
      <p role="status">{statusText(state, program, settings['ai.port'], inAsk)}</p>
      {state.kind !== 'off' && (
        <div className="row">
          <button type="button" className="secondary" disabled={checking} onClick={onCheckAgain}>
            {checking ? 'Checking…' : 'Check again'}
          </button>
          {program === 'ollama' && (state.kind === 'no_ollama' || state.kind === 'too_old') && (
            <button type="button" className="secondary" onClick={openSite}>
              Open ollama.com
            </button>
          )}
        </div>
      )}
    </div>
  );
}
