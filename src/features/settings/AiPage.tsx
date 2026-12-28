import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useSetSetting, useSettings } from './hooks';
import { useAskRunner } from '@/app/AskRunnerProvider';
import { useIndexerSnapshot, useJournalIndexer } from '@/app/JournalIndexerProvider';
import type { IndexerSnapshot, IndexPause } from '@/app/journalIndexer';
import { useRepositories } from '@/app/RepositoryProvider';
import { formatNumber } from '@/domain/services/format';
import type { Settings } from '@/domain/types';
import { AiStatusNote } from '@/features/ask/AiStatusNote';
import { PROGRAMS } from '@/features/ask/programs';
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
        {enabled && <ModelSettings />}
        {settings['ai.embed_model'] && <SearchIndexStatus />}
        <p className="small muted">
          Everything runs on this computer. Life DB talks only to Ollama at 127.0.0.1:11434.
        </p>
      </section>
      <JournalAccess />
      <Chats />
    </section>
  );
}

/** Ollama's status and the models to use (AI-2, AI-3, SEM-1). */
function ModelSettings() {
  const set = useSetSetting();
  const { state, models, search, searchModels, checking, checkAgain } = useAiStatus();
  const [downloading, setDownloading] = useState<'chat' | 'search' | null>(null);
  const usable = state.kind === 'ready' || state.kind === 'model_missing';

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
          value={state.model}
          missing={state.kind === 'model_missing'}
          models={models}
          onChange={(value) => set.mutate({ key: 'ai.model', value })}
        />
      )}
      {running && (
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
              onChange={(value) => set.mutate({ key: 'ai.embed_model', value })}
            />
          )}
          <p className="small muted">
            A search model lets Search also find journal entries that mean the same in other words.
          </p>
          <div className="row">
            <button type="button" className="secondary" onClick={() => setDownloading('search')}>
              Download a search model
            </button>
          </div>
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

/** A choice of models. An empty `value` means none is chosen yet. */
function ModelSelect({
  label,
  value,
  missing,
  models,
  onChange,
}: {
  label: string;
  value: string;
  /** The chosen model isn't in Ollama any more. */
  missing: boolean;
  models: AiModel[];
  onChange: (model: string) => void;
}) {
  const id = useId();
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
            {value} (not in Ollama)
          </option>
        )}
        {models.map((m) => (
          <option key={m.name} value={m.name}>
            {m.name} ({modelSize(m.sizeBytes)})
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
  const program = PROGRAMS[useSettings()['ai.program']].name;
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
