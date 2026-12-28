import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import {
  aiState,
  chatModels,
  searchModels,
  searchModelState,
  type AiState,
  type SearchModelState,
} from './aiState';
import { aiKeys } from './keys';
import { useSetSetting, useSettingsState } from '@/features/settings/hooks';
import type { AiModel } from '@/platform/PlatformService';
import { usePlatform } from '@/platform/PlatformProvider';

/**
 * Whether the companion can answer (AI-2). Asks Ollama when a page using it opens and on
 * `checkAgain`, never on a timer, and not at all while the companion is off. When no model
 * was chosen yet, the first chat model Ollama has is chosen and saved.
 */
export function useAiStatus(): {
  state: AiState;
  /** The chat models Ollama has. */
  models: AiModel[];
  /** The model for searching by meaning (SEM-1); null until Ollama has answered. */
  search: SearchModelState | null;
  /** The search models Ollama has. */
  searchModels: AiModel[];
  checking: boolean;
  checkAgain: () => void;
} {
  const platform = usePlatform();
  const { settings, loaded } = useSettingsState();
  const { mutate: setSetting } = useSetSetting();
  const enabled = settings['ai.enabled'];
  const chosen = settings['ai.model'];
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: aiKeys.statusFor(settings['ai.program'], settings['ai.port']),
    queryFn: () => platform.ai.status(),
    enabled,
    refetchOnMount: 'always',
  });

  let state: AiState;
  if (!loaded) state = { kind: 'checking' };
  else if (!enabled) state = { kind: 'off' };
  // Something that isn't a working Ollama answered, or nothing did in time.
  else if (isError) state = { kind: 'no_ollama' };
  else state = data ? aiState(data, chosen) : { kind: 'checking' };

  const toChoose = state.kind === 'ready' && !chosen ? state.model : null;
  useEffect(() => {
    if (toChoose) setSetting({ key: 'ai.model', value: toChoose });
  }, [toChoose, setSetting]);

  return {
    state,
    models: data ? chatModels(data) : [],
    search: data ? searchModelState(data, settings['ai.embed_model']) : null,
    searchModels: data ? searchModels(data) : [],
    checking: isFetching,
    checkAgain: () => void refetch(),
  };
}
