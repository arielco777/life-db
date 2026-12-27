import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { RELEASES_URL, describeError } from './diagnostics';
import type { AvailableUpdate, PlatformService } from '@/platform/PlatformService';

const MarkdownView = lazy(() =>
  import('@/features/journal/MarkdownView').then((m) => ({ default: m.MarkdownView })),
);

export type BootUpdatePlatform = Pick<
  PlatformService,
  'checkForUpdate' | 'restartApp' | 'openInBrowser' | 'log'
>;

type State =
  | { step: 'idle' }
  | { step: 'checking' }
  | { step: 'found'; update: AvailableUpdate }
  | { step: 'installing'; update: AvailableUpdate; progress: number | null }
  | { step: 'restarting'; update: AvailableUpdate }
  | { step: 'error'; kind: 'check' | 'none' }
  | { step: 'error'; kind: 'install' | 'restart'; update: AvailableUpdate };

function message(state: State): string {
  switch (state.step) {
    case 'idle':
      return '';
    case 'checking':
      return 'Checking for updates…';
    case 'found':
      return `Life DB ${state.update.version} is available.`;
    case 'installing':
      return `Installing Life DB ${state.update.version}…`;
    case 'restarting':
      return `Restarting into Life DB ${state.update.version}…`;
    case 'error':
      switch (state.kind) {
        case 'check':
          return 'Couldn’t check for updates. Check your internet connection and try again.';
        case 'none':
          return 'No newer version is available yet. Your data was saved by a version of Life DB that hasn’t been released.';
        case 'install':
          return 'The update couldn’t be installed. Your data is unchanged. Try again, or download Life DB from its website.';
        case 'restart':
          return `Life DB ${state.update.version} was installed. Close and reopen Life DB to finish.`;
      }
  }
}

/**
 * "Update now" on the "Please update" screen (UPD-1..3). The database never opened, so this
 * uses the platform alone: no providers, no settings, nothing to flush before restarting.
 */
export function BootUpdate({ platform }: { platform: BootUpdatePlatform }) {
  const [state, setState] = useState<State>({ step: 'idle' });
  const mainButton = useRef<HTMLButtonElement>(null);
  const messageEl = useRef<HTMLParagraphElement>(null);

  // NFR-49: after each step, focus its main button, or the message when something failed.
  useEffect(() => {
    if (state.step === 'error') messageEl.current?.focus();
    else if (state.step === 'found') mainButton.current?.focus();
  }, [state.step]);

  const restart = async (update: AvailableUpdate) => {
    setState({ step: 'restarting', update });
    try {
      await platform.restartApp();
    } catch (e) {
      platform.log('error', `Restart after update failed: ${describeError(e)}`);
      setState({ step: 'error', kind: 'restart', update });
    }
  };

  const install = async (update: AvailableUpdate) => {
    setState({ step: 'installing', update, progress: null });
    try {
      await update.install((progress) => setState({ step: 'installing', update, progress }));
    } catch (e) {
      platform.log('error', `Update install failed: ${describeError(e)}`);
      setState({ step: 'error', kind: 'install', update });
      return;
    }
    await restart(update);
  };

  const check = async () => {
    setState({ step: 'checking' });
    try {
      const update = await platform.checkForUpdate();
      setState(update ? { step: 'found', update } : { step: 'error', kind: 'none' });
    } catch (e) {
      platform.log('warn', `Update check failed: ${describeError(e)}`);
      setState({ step: 'error', kind: 'check' });
    }
  };

  const tryAgain = () => {
    if (state.step !== 'error') return;
    if (state.kind === 'install') void install(state.update);
    else if (state.kind === 'restart') void restart(state.update);
    else void check();
  };

  const openDownloads = () => void platform.openInBrowser(RELEASES_URL).catch(() => {});
  const text = message(state);

  return (
    <div className="boot-update">
      {state.step === 'idle' && (
        <button type="button" ref={mainButton} onClick={() => void check()}>
          Update now
        </button>
      )}
      <p
        role="status"
        ref={messageEl}
        tabIndex={-1}
        className={state.step === 'error' ? 'error' : undefined}
        hidden={!text}
      >
        {text}
      </p>
      {state.step === 'checking' && (
        <button type="button" disabled>
          Checking…
        </button>
      )}
      {state.step === 'found' && (
        <>
          {state.update.notes ? (
            <Suspense fallback={<p className="muted">Loading release notes…</p>}>
              <MarkdownView text={state.update.notes} label="Release notes" />
            </Suspense>
          ) : (
            <p className="muted">No release notes for this version.</p>
          )}
          <button type="button" ref={mainButton} onClick={() => void install(state.update)}>
            Install and restart
          </button>
        </>
      )}
      {state.step === 'installing' && (
        <label className="boot-progress">
          {state.progress === null ? 'Downloading…' : `Downloading… ${Math.round(state.progress * 100)}%`}
          <progress max={1} value={state.progress ?? undefined} />
        </label>
      )}
      {state.step === 'error' && (
        <div className="row">
          <button type="button" onClick={tryAgain}>
            Try again
          </button>
          <button type="button" className="secondary" onClick={openDownloads}>
            Open download page
          </button>
        </div>
      )}
    </div>
  );
}
