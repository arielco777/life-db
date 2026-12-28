import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { fakePlatform, type FakePlatform } from './fakePlatform';
import { setup } from './helpers';
import { createAskRunner, type AskRunner } from '@/app/askRunner';
import { AskRunnerProvider } from '@/app/AskRunnerProvider';
import { createJournalIndexer, type JournalIndexer } from '@/app/journalIndexer';
import { JournalIndexerProvider } from '@/app/JournalIndexerProvider';
import { createQueryClient } from '@/app/queryClient';
import { RepositoryProvider } from '@/app/RepositoryProvider';
import { PlatformProvider } from '@/platform/PlatformProvider';
import { ToastProvider } from '@/ui/Toast';

/**
 * Renders UI against real repositories over an in-memory SQLite database (design §9),
 * with the same providers as the app. Pass a function to seed data before the first render.
 * Device features come from a fake PlatformService (pass `platform` to control it).
 * The ask runner is the real one over the fake model, unless a hand-made `runner` is passed.
 * Component test files need `@vitest-environment jsdom`.
 */
type Ctx = Awaited<ReturnType<typeof setup>>;

export async function renderWithApp(
  ui: ReactElement | ((ctx: Ctx) => ReactElement | Promise<ReactElement>),
  {
    route = '/',
    platform = fakePlatform(),
    runner: given,
    indexer: givenIndexer,
    startIndexer = false,
  }: {
    route?: string;
    platform?: FakePlatform;
    runner?: AskRunner;
    /** A hand-made indexer; otherwise the real one, over the fake platform. */
    indexer?: JournalIndexer;
    /** Start the real indexer (off by default, so other tests see no index work). */
    startIndexer?: boolean;
  } = {},
) {
  const ctx = await setup();
  const element = typeof ui === 'function' ? await ui(ctx) : ui;
  const queryClient = createQueryClient();
  const user = userEvent.setup();
  const runner = given ?? createAskRunner({ repos: ctx.repos, ai: platform.ai, queryClient });
  const indexer = givenIndexer ?? createJournalIndexer({ repos: ctx.repos, ai: platform.ai, queryClient });
  if (startIndexer) indexer.start();
  const result = render(
    <RepositoryProvider repos={ctx.repos}>
      <PlatformProvider platform={platform}>
        <QueryClientProvider client={queryClient}>
          <AskRunnerProvider runner={runner}>
            <JournalIndexerProvider indexer={indexer}>
              <ToastProvider>
                <MemoryRouter initialEntries={[route]}>{element}</MemoryRouter>
              </ToastProvider>
            </JournalIndexerProvider>
          </AskRunnerProvider>
        </QueryClientProvider>
      </PlatformProvider>
    </RepositoryProvider>,
  );
  return { ...ctx, ...result, user, queryClient, platform, runner, indexer };
}
