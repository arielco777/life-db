import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { useSetSetting, useSettings } from './hooks';
import { useAskRunner } from '@/app/AskRunnerProvider';
import { useIndexerSnapshot, useJournalIndexer } from '@/app/JournalIndexerProvider';
import type { IndexerSnapshot, IndexPause } from '@/app/journalIndexer';
import { useRepositories } from '@/app/RepositoryProvider';
import { formatNumber } from '@/domain/services/format';
import type { Settings } from '@/domain/types';
import { AiStatusNote } from '@/features/ask/AiStatusNote';
import {
  connectAi,
  modelLabel,
  PROGRAMS,
  programName,
  RECOMMENDED_HINT,
  switchProgram,
  validPort,
} from '@/features/ask/programs';
import type { AiProgram } from '@/domain/types';
import { usePlatform } from '@/platform/PlatformProvider';
import type { FoundAiProgram } from '@/platform/PlatformService';
import { settingsKeys } from './hooks';
import { DownloadModelDialog } from '@/features/ask/DownloadModelDialog';
import { aiKeys } from '@/features/ask/keys';
import { modelSize, RECOMMENDED_EMBED_MODELS, RECOMMENDED_MODELS } from '@/features/ask/models';
import { useAiStatus } from '@/features/ask/useAiStatus';
import type { AiModel } from '@/platform/PlatformService';
import { ConfirmDialog } from '@/ui/ConfirmDialog';
import { useToast } from '@/ui/Toast';

const KEEP_DAYS: { value: Settings['ai.chats_keep_days']; label: string }[] = [
  { value: 0, label: 'Never' },
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
  { value: 365, label: '1 year' },
];

/** Settings → AI (V1.4.0 design §5.2): the companion, its model, journal access and chats. */
export function AiPage() {
  const ids = useId();
  const settings = useSettings();
  const set = useSetSetting();
  const runner = useAskRunner();
  const enabled = settings['ai.enabled'];

  return (
    <section className="stack">
      <section className="card stack" aria-labelledby={`${ids}-ai`}>
        <h2 id={`${ids}-ai`}>AI companion</h2>
        <p>
          Ask questions about your life in plain words. Life DB works out the numbers, and a model running on
          your computer writes the answer.
        </p>
        <label className="check-row row">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => {
              // Off means off now, also for an answer being written (AI-18).
              if (!e.target.checked) runner.stop();
              set.mutate({ key: 'ai.enabled', value: e.target.checked });
            }}
          />
          <span>Use the AI companion</span>
        </label>
        {enabled && <ProgramSettings />}
        {enabled && <ModelSettings />}
        {settings['ai.embed_model'] && <SearchIndexStatus />}
        <p className="small muted">
          Everything runs on this computer. Life DB talks only to {programName(settings['ai.program'])} at
          127.0.0.1:{settings['ai.port']}.
        </p>
      </section>
      <JournalAccess />
      <Chats />
    </section>
  );
}

/**
 * Which AI program, on which port, with which key (AI-20, AI-21, AI-25, AI-26). A new program or
 * port goes through `switchProgram`, which clears what belonged to the old one.
 */
function ProgramSettings() {
  const ids = useId();
  const repos = useRepositories();
  const indexer = useJournalIndexer();
  const platform = usePlatform();
  const qc = useQueryClient();
  const toast = useToast();
  const settings = useSettings();
  const program = settings['ai.program'];
  const port = settings['ai.port'];
  const [portText, setPortText] = useState(String(port));
  const [portError, setPortError] = useState<string | null>(null);
  const [found, setFound] = useState<FoundAiProgram[] | null>(null);
  const [keyText, setKeyText] = useState(settings['ai.api_key']);
  /** The user typed in the key field since it was last saved. */
  const keyTyped = useRef(false);

  const switchTo = useMutation({
    // One switch at a time, in the order asked: a port saved as focus leaves the field, then the
    // program whose click moved it, ends on that program. Nothing is disabled meanwhile, so no
    // click is lost, however the browser moves focus.
    scope: { id: SWITCH_SCOPE },
    mutationFn: async (to: { program: AiProgram; port: number }) => {
      const now = await repos.settings.getAll();
      if (now['ai.program'] === to.program && now['ai.port'] === to.port) return;
      await switchProgram(repos, indexer, to, (saved) => {
        connectAi(platform.ai, saved);
        qc.setQueryData(settingsKeys.all, saved);
      });
    },
    onSuccess: (_, to) => {
      setPortText(String(to.port));
      setPortError(null);
      // The key went with the old program (AI-25). Only one being typed now is for the new one: an
      // old key still showing in a focused field must not be saved again.
      if (!keyTyped.current) setKeyText('');
    },
    onError: (e) => toast.error(e),
    onSettled: () => void qc.invalidateQueries({ queryKey: settingsKeys.all }),
  });
  const look = useMutation({
    mutationFn: () => platform.ai.findPrograms(),
    onSuccess: setFound,
    onError: (e) => toast.error(e),
  });

  const choose = (to: { program: AiProgram; port: number }) => {
    if (to.program !== program || to.port !== port) switchTo.mutate(to);
  };
  const savePort = () => {
    const next = Number(portText.trim());
    if (!/^\d+$/.test(portText.trim()) || !validPort(next)) {
      setPortError('Enter a port from 1024 to 65535.');
      return;
    }
    setPortError(null);
    choose({ program, port: next });
  };
  // In the switches' queue, so a port saved just before can't clear it afterwards. Connecting is
  // part of the work, so it happens even if the page is left meanwhile.
  const saveKey = useMutation({
    scope: { id: SWITCH_SCOPE },
    mutationFn: async (value: string) => {
      if ((await repos.settings.get('ai.api_key')) === value) return;
      await repos.settings.set('ai.api_key', value);
      const saved = await repos.settings.getAll();
      connectAi(platform.ai, saved);
      qc.setQueryData(settingsKeys.all, saved);
      // Not awaited: a program chosen next shouldn't wait for the status to answer.
      void qc.invalidateQueries({ queryKey: aiKeys.status });
    },
    onError: (e) => toast.error(e),
  });

  return (
    <>
      <fieldset className="stack" aria-busy={switchTo.isPending || undefined}>
        <legend>AI program</legend>
        <div className="row">
          {Object.values(PROGRAMS).map((p) => (
            <label key={p.id} className="check-row row">
              <input
                type="radio"
                name={`${ids}-program`}
                checked={program === p.id}
                onChange={() => choose({ program: p.id, port: p.defaultPort })}
              />
              <span>{p.id === 'openai' ? 'Other program (OpenAI-compatible)' : p.name}</span>
            </label>
          ))}
        </div>
        {program === 'openai' && (
          <p className="small muted">
            Life DB only connects to this computer. If the program on this port sends your questions to an
            online service or another computer, they leave this computer with it.
          </p>
        )}
        <div className="field">
          <label htmlFor={`${ids}-port`}>Port</label>
          <div className="row">
            <input
              id={`${ids}-port`}
              inputMode="numeric"
              value={portText}
              aria-invalid={portError ? true : undefined}
              aria-describedby={`${ids}-port-note`}
              onChange={(e) => setPortText(e.target.value)}
              // Saved on leaving the field, whatever is next: a program clicked meanwhile queues its own
              // switch after this one, and wins.
              onBlur={() => {
                if (portText !== String(port)) savePort();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') savePort();
              }}
            />
            <span id={`${ids}-port-note`} className="small muted">
              {portError ?? 'On this computer (127.0.0.1)'}
            </span>
          </div>
        </div>
        <div className="row">
          <button type="button" className="secondary" disabled={look.isPending} onClick={() => look.mutate()}>
            {look.isPending ? 'Looking…' : 'Look for AI programs'}
          </button>
        </div>
        {found && (
          <div className="stack" role="status">
            {found.length === 0 ? (
              <p>No AI program is answering on the usual ports. Start one, or enter its port.</p>
            ) : (
              <div className="row">
                {found.map((f) => (
                  <button
                    key={`${f.program}-${f.port}`}
                    type="button"
                    className="secondary"
                    onClick={() => choose({ program: f.program, port: f.port })}
                  >
                    Use {PROGRAMS[f.program].name} on port {f.port}
                    {f.needsKey ? ' (needs a key)' : ''}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {program !== 'ollama' && (
          <div className="field">
            <label htmlFor={`${ids}-key`}>Access key</label>
            <div className="row">
              <input
                id={`${ids}-key`}
                type="password"
                autoComplete="off"
                value={keyText}
                aria-describedby={`${ids}-key-note`}
                onChange={(e) => {
                  keyTyped.current = true;
                  setKeyText(e.target.value);
                }}
                onBlur={() => {
                  if (!keyTyped.current) return;
                  keyTyped.current = false;
                  saveKey.mutate(keyText);
                }}
              />
              <span id={`${ids}-key-note`} className="small muted">
                Optional. Only if you started the program with one.
              </span>
            </div>
          </div>
        )}
      </fieldset>
    </>
  );
}

/** The program's status and the models to use (AI-2, AI-3, AI-22, AI-23, AI-24, SEM-1). */
function ModelSettings() {
  const set = useSetSetting();
  const program = useSettings()['ai.program'];
  const ollama = program === 'ollama';
  const { state, models, search, searchModels, checking, checkAgain } = useAiStatus();
  const [downloading, setDownloading] = useState<'chat' | 'search' | null>(null);
  const usable =
    state.kind === 'ready' ||
    state.kind === 'model_missing' ||
    state.kind === 'no_structured' ||
    state.kind === 'choose';
  const running = usable || state.kind === 'no_model';

  const close = () => setDownloading(null);
  // The first model of its kind is chosen; a later download keeps the choice.
  const downloaded = (model: string) => {
    if (downloading === 'chat' && state.kind !== 'ready') set.mutate({ key: 'ai.model', value: model });
    if (downloading === 'search' && search?.kind !== 'ready')
      set.mutate({ key: 'ai.embed_model', value: model });
    close();
    checkAgain();
  };

  return (
    <>
      <AiStatusNote state={state} checking={checking} onCheckAgain={checkAgain} />
      {usable && (
        <ModelSelect
          label="Model"
          value={state.kind === 'choose' ? '' : state.model}
          missing={state.kind === 'model_missing'}
          models={models}
          program={programName(program)}
          onChange={(value) => set.mutate({ key: 'ai.model', value })}
        />
      )}
      {running && !ollama && (
        <p className="small muted">
          {PROGRAMS[program].modelsHint} {RECOMMENDED_HINT}
        </p>
      )}
      {running && ollama && (
        <div className="row">
          <button
            type="button"
            className={state.kind === 'no_model' ? undefined : 'secondary'}
            onClick={() => setDownloading('chat')}
          >
            Download a model
          </button>
        </div>
      )}
      {running && search && (
        <>
          {(searchModels.length > 0 || search.kind !== 'no_model') && (
            <ModelSelect
              label="Search model"
              value={search.kind === 'no_model' ? '' : search.model}
              missing={search.kind === 'model_missing'}
              models={searchModels}
              program={programName(program)}
              onChange={(value) => set.mutate({ key: 'ai.embed_model', value })}
            />
          )}
          {!ollama && searchModels.length === 0 ? (
            <p className="small muted">{NO_SEARCH_MODEL[program]}</p>
          ) : (
            <p className="small muted">
              A search model lets Search also find journal entries that mean the same in other words.
            </p>
          )}
          {ollama && (
            <div className="row">
              <button type="button" className="secondary" onClick={() => setDownloading('search')}>
                Download a search model
              </button>
            </div>
          )}
        </>
      )}
      {downloading && (
        <DownloadModelDialog
          title={downloading === 'chat' ? 'Download a model' : 'Download a search model'}
          offered={downloading === 'chat' ? RECOMMENDED_MODELS : RECOMMENDED_EMBED_MODELS}
          installed={downloading === 'chat' ? models : searchModels}
          onDownloaded={downloaded}
          onClose={close}
        />
      )}
    </>
  );
}

/** Program switches and key saves run one at a time, in the order asked. */
const SWITCH_SCOPE = 'ai-program-switch';

/** AI-24: when a program other than Ollama offers no search model. */
const NO_SEARCH_MODEL: Record<Exclude<AiProgram, 'ollama'>, string> = {
  llama_cpp:
    "llama.cpp isn't offering a search model. For search by meaning alongside chat, start llama.cpp in router mode with an embedding model as well, and turn on embeddings for that model.",
  openai: "This program isn't offering a search model. Load an embedding model in it.",
};

/** A choice of models. An empty `value` means none is chosen yet. */
function ModelSelect({
  label,
  value,
  missing,
  models,
  program,
  onChange,
}: {
  label: string;
  value: string;
  /** The chosen model isn't in the program any more. */
  missing: boolean;
  models: AiModel[];
  /** The program's name, as messages say it. */
  program: string;
  onChange: (model: string) => void;
}) {
  const id = useId();
  // Two files with the same name in different folders are told apart by their whole paths.
  const labels = models.map((m) => modelLabel(m.name));
  const nameOf = (name: string) =>
    labels.filter((l) => l === modelLabel(name)).length > 1 ? name : modelLabel(name);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {!value && (
          <option value="" disabled>
            None chosen
          </option>
        )}
        {missing && (
          <option value={value} disabled>
            {nameOf(value)} (not in {program})
          </option>
        )}
        {models.map((m) => (
          <option key={m.name} value={m.name}>
            {m.sizeBytes > 0 ? `${nameOf(m.name)} (${modelSize(m.sizeBytes)})` : nameOf(m.name)}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Why indexing is paused, naming the chosen program where it matters (AI-22). */
const PAUSED: Record<IndexPause, (program: string) => string> = {
  companion_off: () => 'the AI companion is off',
  journal_access_off: () => 'journal access is off',
  no_search_model: () => 'no search model is chosen',
  search_model_missing: (name) => `the search model isn't in ${name} any more`,
  needs_key: (name) => `${name} needs an access key`,
  program_loading: (name) => `${name} is loading a model`,
  program_not_running: (name) => `${name} isn't running`,
};

function indexText({ state, reason, error }: IndexerSnapshot, program: string): string {
  if (state === 'ready') return 'Ready';
  if (state === 'failed') return `Stopped by a problem, and will try again${error ? `: ${error}` : ''}`;
  return reason ? `Paused: ${PAUSED[reason](program)}` : 'Paused';
}

/** How far the journal's index for searching by meaning is (SEM-3). */
function SearchIndexStatus() {
  const snapshot = useIndexerSnapshot();
  const program = programName(useSettings()['ai.program']);
  // Counting up isn't announced: it changes several times a second.
  if (snapshot.state === 'indexing')
    return (
      <label className="download-progress">
        Search by meaning: {formatNumber(snapshot.ready)} of {formatNumber(snapshot.total)} entries ready
        <progress max={snapshot.total || 1} value={snapshot.ready} />
      </label>
    );
  return <p role="status">Search by meaning: {indexText(snapshot, program)}</p>;
}

/** Journal access (AI-14): off by default; turning it on asks first. */
function JournalAccess() {
  const ids = useId();
  const settings = useSettings();
  const set = useSetSetting();
  const runner = useAskRunner();
  const [confirming, setConfirming] = useState(false);
  const allow = (value: boolean) => {
    // An answer being prepared read this setting when it started, so it has to stop (AI-14).
    if (!value) runner.stop();
    set.mutate({ key: 'ai.journal_access', value });
  };

  return (
    <section className="card stack" aria-labelledby={`${ids}-title`}>
      <h2 id={`${ids}-title`}>Journal</h2>
      <label className="check-row row">
        <input
          type="checkbox"
          checked={settings['ai.journal_access']}
          aria-describedby={`${ids}-hint`}
          onChange={(e) => (e.target.checked ? setConfirming(true) : allow(false))}
        />
        <span>Let the companion read my journal</span>
      </label>
      <p id={`${ids}-hint`} className="small muted">
        Entries marked “Keep from companion” are never read. This also lets Life DB search your journal by
        meaning, with your chat model checking the results.
      </p>
      {settings['ai.journal_access'] && settings['ai.embed_model'] && <ClearSearchIndex />}
      {confirming && (
        <ConfirmDialog
          title="Let the companion read your journal?"
          confirmLabel="Let it read"
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            allow(true);
          }}
        >
          <p>
            It runs on this computer, and nothing leaves it. Entries marked Keep from companion are never
            read.
          </p>
        </ConfirmDialog>
      )}
    </section>
  );
}

/** Deletes everything kept for searching by meaning (SEM-4). */
function ClearSearchIndex() {
  const indexer = useJournalIndexer();
  const toast = useToast();
  const program = useSettings()['ai.program'];
  const [confirming, setConfirming] = useState(false);
  const clear = useMutation({
    mutationFn: () => indexer.clear(),
    onError: (e) => toast.error(e),
    onSettled: () => setConfirming(false),
  });

  return (
    <>
      <div className="row">
        <button type="button" className="secondary" onClick={() => setConfirming(true)}>
          Clear search index
        </button>
        <span className="small muted" role="status">
          {clear.isSuccess && 'Search index cleared.'}
        </span>
      </div>
      {program !== 'ollama' && (
        // SEM-3: without details from the program, a model replaced under the same name may go unnoticed.
        <p className="small muted">
          If you replace the search model in {programName(program)} with another of the same name, clear the
          search index.
        </p>
      )}
      {confirming && (
        <ConfirmDialog
          title="Clear the search index?"
          confirmLabel="Clear search index"
          busy={clear.isPending}
          onCancel={() => setConfirming(false)}
          onConfirm={() => clear.mutate()}
        >
          <p>
            Life DB deletes what it worked out from your journal for searching by meaning, then builds it
            again if search by meaning is on. Your journal entries stay as they are.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}

/** Cleaning up saved chats (AI-8). Shown with the companion off too: chats stay until deleted. */
function Chats() {
  const ids = useId();
  const settings = useSettings();
  const set = useSetSetting();
  const { aiChats } = useRepositories();
  const qc = useQueryClient();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const removeAll = useMutation({
    mutationFn: () => aiChats.removeAll(),
    onError: (e) => toast.error(e),
    onSuccess: () => qc.invalidateQueries({ queryKey: aiKeys.chats }),
    onSettled: () => setConfirming(false),
  });

  return (
    <section className="card stack" aria-labelledby={`${ids}-title`}>
      <h2 id={`${ids}-title`}>Chats</h2>
      <div className="field">
        <label htmlFor={`${ids}-keep`}>Delete chats older than</label>
        <select
          id={`${ids}-keep`}
          aria-describedby={`${ids}-hint`}
          value={settings['ai.chats_keep_days']}
          onChange={(e) =>
            set.mutate({
              key: 'ai.chats_keep_days',
              value: Number(e.target.value) as Settings['ai.chats_keep_days'],
            })
          }
        >
          {KEEP_DAYS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>
        <p id={`${ids}-hint`} className="small muted">
          Counted from a chat's last message, and done when the app starts.
        </p>
      </div>
      <div className="row">
        <button type="button" className="secondary" onClick={() => setConfirming(true)}>
          Delete all chats
        </button>
        <span className="small muted" role="status">
          {removeAll.isSuccess && 'All chats deleted.'}
        </span>
      </div>
      {confirming && (
        <ConfirmDialog
          title="Delete all chats?"
          confirmLabel="Delete all chats"
          danger
          busy={removeAll.isPending}
          onCancel={() => setConfirming(false)}
          onConfirm={() => removeAll.mutate()}
        >
          <p>Every question and answer is erased. Your habits, journal and other data stay.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
