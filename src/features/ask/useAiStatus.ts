import { useQuery, useQueryClient } from '@tanstack/react-query';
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
import { connectAi } from './programs';
import type { Settings } from '@/domain/types';
import { settingsKeys, useSetSetting, useSettingsState } from '@/features/settings/hooks';
import type { AiModel } from '@/platform/PlatformService';
import { usePlatform } from '@/platform/PlatformProvider';

/**
 * Whether the companion can answer (AI-2, AI-22). Asks the chosen program when a page using it
 * opens and on `checkAgain`, never on a timer, and not at all while the companion is off. When no
 * model was chosen yet and one is safe to choose (AI-23), it's chosen and saved.
 *
 * The structured-answer check (design §3.2) is asked only from here: once per session for a
 * program, port and model, and again on `checkAgain`. The status shows *checking* until it answers.
 */
export function useAiStatus(): {
  state: AiState;
  /** The chat models the program offers. */
  models: AiModel[];
  /** The model for searching by meaning (SEM-1); null until the program has answered. */
  search: SearchModelState | null;
  /** The search models the program offers. */
  searchModels: AiModel[];
  checking: boolean;
  checkAgain: () => void;
} {
  const platform = usePlatform();
  const qc = useQueryClient();
  const { settings, loaded } = useSettingsState();
  const { mutate: setSetting } = useSetSetting();
  const enabled = settings['ai.enabled'];
  const chosen = settings['ai.model'];
  const program = settings['ai.program'];
  const port = settings['ai.port'];
  const status = useQuery({
    queryKey: aiKeys.statusFor(program, port),
    queryFn: () => {
      // The key names the program, so the answer must come from it. The cache, not this render's
      // settings: a key saved a moment ago may not have rendered yet.
      connectAi(platform.ai, qc.getQueryData<Settings>(settingsKeys.all) ?? settings);
      return platform.ai.status();
    },
    enabled: loaded && enabled,
    refetchOnMount: 'always',
    // Switching back to a program asks it again, instead of showing what it said before (AI-20).
    staleTime: 0,
  });
  const { data, isError } = status;

  let base: AiState;
  if (!loaded) base = { kind: 'checking' };
  else if (!enabled) base = { kind: 'off' };
  // Something that isn't a working program answered, or nothing did in time.
  else if (isError) base = { kind: 'no_ollama' };
  else base = data ? aiState(data, chosen, program) : { kind: 'checking' };

  // Ollama always gives structured answers (V1.4.0), so it's never checked or kept waiting.
  const model = base.kind === 'ready' && program !== 'ollama' ? base.model : null;
  const check = useQuery({
    queryKey: aiKeys.checkFor(program, port, model ?? ''),
    queryFn: ({ signal }) => platform.ai.check(model!, signal),
    enabled: model !== null,
    // Once per session; Check again asks again.
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });

  let state = base;
  if (model !== null) {
    if (check.data === 'no_structured') state = { kind: 'no_structured', model };
    // Unknown after a failed check: answering just tries, and falls back as before.
    else if (check.isPending) state = { kind: 'checking' };
  }

  const toChoose = base.kind === 'ready' && !chosen ? base.model : null;
  useEffect(() => {
    if (toChoose) setSetting({ key: 'ai.model', value: toChoose });
  }, [toChoose, setSetting]);

  return {
    state,
    models: data ? chatModels(data) : [],
    search: data ? searchModelState(data, settings['ai.embed_model']) : null,
    searchModels: data ? searchModels(data) : [],
    checking: status.isFetching || check.isFetching,
    checkAgain: () => {
      void status.refetch();
      if (model !== null) void check.refetch();
    },
  };
}
