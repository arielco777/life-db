import { useEffect, useRef, useState } from 'react';
import { isOlder } from './aiState';
import { modelSize, RECOMMENDED_MODELS, type RecommendedModel } from './models';
import { AiError, type AiModel } from '@/platform/PlatformService';
import { usePlatform } from '@/platform/PlatformProvider';
import { Modal } from '@/ui/Modal';

function problem(e: unknown): string {
  if (e instanceof AiError && e.kind === 'unreachable') return "Couldn't reach Ollama. Is it still running?";
  return `The download didn't finish: ${e instanceof Error ? e.message : String(e)}`;
}

/**
 * Downloads a recommended model through Ollama, with progress and Cancel (AI-3). Closing is
 * off while downloading, so a stray Escape doesn't throw a long download away.
 */
export function DownloadModelDialog({
  installed,
  version = '',
  onDownloaded,
  onClose,
}: {
  installed: AiModel[];
  /** Ollama's version: some models need a newer one. */
  version?: string;
  onDownloaded: (model: string) => void;
  onClose: () => void;
}) {
  const platform = usePlatform();
  const [downloading, setDownloading] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController>(undefined);
  // Leaving the page (or locking the app) stops the download.
  useEffect(() => () => abort.current?.abort(), []);

  const download = async ({ name: model, minOllama }: RecommendedModel) => {
    if (minOllama && isOlder(version, minOllama)) {
      setError(`Your Ollama is too old for ${model}. Update it from ollama.com.`);
      return;
    }
    const controller = new AbortController();
    abort.current = controller;
    setDownloading(model);
    setProgress(null);
    setError(null);
    try {
      await platform.ai.pull(model, setProgress, controller.signal);
    } catch (e) {
      setDownloading(null);
      if (!controller.signal.aborted) setError(problem(e));
      return;
    }
    onDownloaded(model);
  };

  const percent = progress === null ? '' : ` ${Math.round(progress * 100)}%`;
  return (
    <Modal
      title={downloading ? `Downloading ${downloading}` : 'Download a model'}
      stepKey={downloading ? 'downloading' : 'choose'}
      onClose={downloading ? undefined : onClose}
    >
      {downloading ? (
        <>
          <label className="download-progress">
            {`Downloading…${percent}`}
            <progress max={1} value={progress ?? undefined} />
          </label>
          <div className="dialog-actions">
            <button type="button" className="secondary" onClick={() => abort.current?.abort()}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          <p>Ollama downloads the model to this computer. You can remove it later in Ollama.</p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <ul className="plain list">
            {RECOMMENDED_MODELS.map((m, i) => (
              <li key={m.name} className="list-row">
                <span className="grow stack-xs">
                  <span>
                    {m.name}
                    {i === 0 && <span className="badge">Recommended</span>}
                  </span>
                  <span className="small muted">
                    {modelSize(m.downloadBytes)} · {m.note}
                  </span>
                </span>
                {installed.some((x) => x.name === m.name) ? (
                  <span className="small muted">Downloaded</span>
                ) : (
                  <button
                    type="button"
                    className="secondary"
                    aria-label={`Download ${m.name}`}
                    onClick={() => void download(m)}
                  >
                    Download
                  </button>
                )}
              </li>
            ))}
          </ul>
          <div className="dialog-actions">
            <button type="button" className="secondary" onClick={onClose}>
              Close
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
