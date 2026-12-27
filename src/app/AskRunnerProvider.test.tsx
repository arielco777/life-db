// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import type { AskRunner, AskSnapshot } from './askRunner';
import { AskRunnerProvider, useAskRun } from './AskRunnerProvider';

/** A hand-made runner: what page tests can use. */
function fakeRunner() {
  let snapshot: AskSnapshot = { run: null };
  const listeners = new Set<() => void>();
  const runner: AskRunner = {
    ask: async () => 'c1',
    choose: async () => {},
    retry: async () => {},
    stop: () => {},
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getSnapshot: () => snapshot,
  };
  const set = (next: AskSnapshot) => {
    snapshot = next;
    for (const l of listeners) l();
  };
  return { runner, set };
}

function Live() {
  const run = useAskRun();
  return <p>{run ? `${run.step}: ${run.text}` : 'idle'}</p>;
}

describe('AskRunnerProvider', () => {
  it('re-renders as the run changes', () => {
    const { runner, set } = fakeRunner();
    render(
      <AskRunnerProvider runner={runner}>
        <Live />
      </AskRunnerProvider>,
    );
    expect(screen.getByText('idle')).toBeInTheDocument();
    act(() =>
      set({ run: { chatId: 'c1', question: 'Sleep?', step: 'writing', text: 'You slept', sources: [] } }),
    );
    expect(screen.getByText('writing: You slept')).toBeInTheDocument();
    act(() => set({ run: null }));
    expect(screen.getByText('idle')).toBeInTheDocument();
  });

  it('needs the provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Live />)).toThrow('useAskRunner() used outside <AskRunnerProvider>');
  });
});
