import type { AiState } from './aiState';
import { usePlatform } from '@/platform/PlatformProvider';
import { useToast } from '@/ui/Toast';

const OLLAMA_DOWNLOAD_URL = 'https://ollama.com/download';

function statusText(state: AiState): string {
  switch (state.kind) {
    case 'off':
      return 'The AI companion is off.';
    case 'checking':
      return 'Looking for Ollama…';
    case 'no_ollama':
      return "Ollama isn't running on this computer. Install it from ollama.com, start it, then check again.";
    case 'too_old':
      return 'Your Ollama is too old for Life DB. Update it from ollama.com.';
    case 'no_model':
      return 'Ollama is running but has no chat models yet.';
    case 'model_missing':
      return `${state.model} isn't in Ollama any more. Choose another model.`;
    case 'ready':
      return `Ollama is running with ${state.model}.`;
  }
}

/** The companion's status in words (AI-2), with Check again and, when it helps, Open ollama.com. */
export function AiStatusNote({
  state,
  checking,
  onCheckAgain,
}: {
  state: AiState;
  checking: boolean;
  onCheckAgain: () => void;
}) {
  const platform = usePlatform();
  const toast = useToast();
  const openSite = () =>
    void platform.openInBrowser(OLLAMA_DOWNLOAD_URL).catch((e: unknown) => toast.error(e));

  return (
    <div className="stack">
      <p role="status">{statusText(state)}</p>
      {state.kind !== 'off' && (
        <div className="row">
          <button type="button" className="secondary" disabled={checking} onClick={onCheckAgain}>
            {checking ? 'Checking…' : 'Check again'}
          </button>
          {(state.kind === 'no_ollama' || state.kind === 'too_old') && (
            <button type="button" className="secondary" onClick={openSite}>
              Open ollama.com
            </button>
          )}
        </div>
      )}
    </div>
  );
}
