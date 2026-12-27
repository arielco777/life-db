import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useSetSetting, useSettings } from './hooks';
import { useAskRunner } from '@/app/AskRunnerProvider';
import { useRepositories } from '@/app/RepositoryProvider';
import type { Settings } from '@/domain/types';
import { AiStatusNote } from '@/features/ask/AiStatusNote';
import { DownloadModelDialog } from '@/features/ask/DownloadModelDialog';
import { aiKeys } from '@/features/ask/keys';
import { modelSize } from '@/features/ask/models';
import { useAiStatus } from '@/features/ask/useAiStatus';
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
        <p className="small muted">
          Everything runs on this computer. Life DB talks only to Ollama at 127.0.0.1:11434.
        </p>
      </section>
      <JournalAccess />
      <Chats />
    </section>
  );
}

/** Ollama's status and the model to use (AI-2, AI-3). */
function ModelSettings() {
  const id = useId();
  const set = useSetSetting();
  const { state, models, version, checking, checkAgain } = useAiStatus();
  const [downloading, setDownloading] = useState(false);
  const usable = state.kind === 'ready' || state.kind === 'model_missing';

  const downloaded = (model: string) => {
    setDownloading(false);
    if (state.kind !== 'ready') set.mutate({ key: 'ai.model', value: model });
    checkAgain();
  };

  return (
    <>
      <AiStatusNote state={state} checking={checking} onCheckAgain={checkAgain} />
      {usable && (
        <div className="field">
          <label htmlFor={id}>Model</label>
          <select
            id={id}
            value={state.model}
            onChange={(e) => set.mutate({ key: 'ai.model', value: e.target.value })}
          >
            {state.kind === 'model_missing' && (
              <option value={state.model} disabled>
                {state.model} (not in Ollama)
              </option>
            )}
            {models.map((m) => (
              <option key={m.name} value={m.name}>
                {m.name} ({modelSize(m.sizeBytes)})
              </option>
            ))}
          </select>
        </div>
      )}
      {(usable || state.kind === 'no_model') && (
        <div className="row">
          <button
            type="button"
            className={state.kind === 'no_model' ? undefined : 'secondary'}
            onClick={() => setDownloading(true)}
          >
            Download a model
          </button>
        </div>
      )}
      {downloading && (
        <DownloadModelDialog
          installed={models}
          version={version}
          onDownloaded={downloaded}
          onClose={() => setDownloading(false)}
        />
      )}
    </>
  );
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
        Entries marked “Keep from companion” are never read.
      </p>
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
