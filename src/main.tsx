import { QueryClientProvider } from '@tanstack/react-query';
import { isTauri } from '@tauri-apps/api/core';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { App } from './app/App';
import { createAskRunner, type AskRunner } from './app/askRunner';
import { AskRunnerProvider } from './app/AskRunnerProvider';
import { createJournalIndexer, type JournalIndexer } from './app/journalIndexer';
import { JournalIndexerProvider } from './app/JournalIndexerProvider';
import { afterInteractive } from './app/startup';
import { boot, type BootResult } from './app/boot';
import { BootScreen } from './app/BootScreen';
import { installCloseGuard } from './app/closeGuard';
import { installErrorLogging } from './app/diagnostics';
import { createQueryClient } from './app/queryClient';
import { RepositoryProvider } from './app/RepositoryProvider';
import type { Repositories } from './domain/repositories';
import { connectAi } from './features/ask/programs';
import { LockScreen } from './features/lock/LockScreen';
import { PlatformProvider } from './platform/PlatformProvider';
import { tauriPlatform } from './platform/tauriPlatform';
import { ToastProvider } from './ui/Toast';
import './ui/tokens.css';
import './ui/app.css';

// DIST-6: uncaught errors go to the local log file from the very start.
if (isTauri()) installErrorLogging(tauriPlatform);

const queryClient = createQueryClient();

/**
 * One ask runner per open database, beside the query client (design §4.7): it outlives the
 * Ask page, so an answer keeps streaming and is saved while the user is elsewhere.
 */
const runners = new WeakMap<Repositories, AskRunner>();
function askRunnerFor(repos: Repositories): AskRunner {
  let runner = runners.get(repos);
  if (!runner) {
    runner = createAskRunner({ repos, ai: tauriPlatform.ai, queryClient });
    runners.set(repos, runner);
  }
  return runner;
}

/** One search index builder per open database, started once the app is up (V1.4.1 §4.3). */
const indexers = new WeakMap<Repositories, JournalIndexer>();
function indexerFor(repos: Repositories): JournalIndexer {
  let indexer = indexers.get(repos);
  if (!indexer) {
    const created = createJournalIndexer({ repos, ai: tauriPlatform.ai, queryClient });
    // The connection first, so the indexer's first call goes to the chosen program (design §4).
    afterInteractive(
      () =>
        void repos.settings
          .getAll()
          .then((settings) => connectAi(tauriPlatform.ai, settings))
          .catch(() => {})
          .finally(() => created.start()),
    );
    indexers.set(repos, (indexer = created));
  }
  return indexer;
}

function Root() {
  const [result, setResult] = useState<BootResult | null>(null);
  useEffect(() => {
    void boot().then(setResult);
    void installCloseGuard();
  }, []);

  if (result?.kind === 'locked')
    return (
      <PlatformProvider platform={tauriPlatform}>
        <LockScreen
          kind={result.lockKind}
          onUnlocked={() => {
            // The database is open now: start up as usual (migrations, backups, daily view).
            setResult(null);
            void boot().then(setResult);
          }}
        />
      </PlatformProvider>
    );
  if (!result || result.kind !== 'ready') return <BootScreen result={result} />;
  return (
    <RepositoryProvider repos={result.repos}>
      <PlatformProvider platform={tauriPlatform}>
        <QueryClientProvider client={queryClient}>
          <AskRunnerProvider runner={askRunnerFor(result.repos)}>
            <JournalIndexerProvider indexer={indexerFor(result.repos)}>
              <ToastProvider>
                <HashRouter>
                  <App />
                </HashRouter>
              </ToastProvider>
            </JournalIndexerProvider>
          </AskRunnerProvider>
        </QueryClientProvider>
      </PlatformProvider>
    </RepositoryProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
