import { Link, useNavigate, useParams } from 'react-router-dom';
import { AiStatusNote } from './AiStatusNote';
import { ChatList } from './ChatList';
import { ChatLog } from './ChatLog';
import { exampleQuestions } from './examples';
import { useChat, useChats } from './hooks';
import { QuestionBox } from './QuestionBox';
import { modelLabel } from './programs';
import { useAiStatus } from './useAiStatus';
import { useAskRun, useAskRunner } from '@/app/AskRunnerProvider';
import { useGoals } from '@/features/goals/hooks';
import { useHabits } from '@/features/habits/hooks';
import { useAccounts } from '@/features/money/hooks';
import { useSetSetting, useSettings, useSettingsState } from '@/features/settings/hooks';
import { BackLink } from '@/ui/BackLink';
import { useToast } from '@/ui/Toast';
import { useMediaQuery } from '@/ui/useMediaQuery';

/**
 * /ask and /ask/:id (AI-5): the chats beside the current one, or above it on narrow windows.
 * Answers are written by the runner, outside this page, so leaving it doesn't stop them.
 */
export function AskPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const runner = useAskRunner();
  const run = useAskRun();
  const chats = useChats();
  const chat = useChat(id);
  const status = useAiStatus();
  const narrow = useMediaQuery('(max-width: 767px)');
  const ready = status.state.kind === 'ready';
  const messages = chat.data?.messages ?? [];

  const attempt = async (action: () => Promise<unknown>): Promise<boolean> => {
    try {
      await action();
      return true;
    } catch (e) {
      toast.error(e);
      return false;
    }
  };
  const ask = (question: string) =>
    attempt(async () => {
      const chatId = await runner.ask(id ?? null, question);
      if (chatId !== id) await navigate(`/ask/${chatId}`);
    });

  const list = (
    <ChatList
      chats={chats.data ?? []}
      busyChat={run?.chatId}
      onDeleted={(deleted) => deleted === id && void navigate('/ask', { replace: true })}
    />
  );

  return (
    <section className="stack ask-page">
      <header className="page-header">
        <h1 className="page-title">Ask</h1>
        <Link to="/ask" className="button">
          New chat
        </Link>
      </header>
      <div className="ask-columns">
        {narrow ? (
          // Closes again when a chat is opened from it.
          <details key={id ?? ''} className="ask-chats">
            <summary>Chats</summary>
            {list}
          </details>
        ) : (
          <aside className="ask-chats" aria-label="Chats">
            {list}
          </aside>
        )}
        <div className="ask-chat">
          {ready && <FirstUseNote />}
          {id && chat.data === null ? (
            <div className="stack">
              <p className="muted">This chat doesn't exist or was deleted.</p>
              <BackLink to="/ask">New chat</BackLink>
            </div>
          ) : (
            <>
              {id ? (
                <ChatLog
                  key={id}
                  messages={messages}
                  run={run?.chatId === id ? run : null}
                  canAsk={ready && !run}
                  onChoose={(m, option) => void attempt(() => runner.choose(id, m.id, option))}
                  onRetry={(m) => void attempt(() => runner.retry(id, m.id))}
                />
              ) : (
                ready && <Examples disabled={!!run} onAsk={(q) => void ask(q)} />
              )}
              <div className="ask-foot">
                {ready ? (
                  <QuestionBox
                    key={id ?? ''}
                    chatId={id}
                    busyChat={run?.chatId}
                    onAsk={ask}
                    onStop={() => runner.stop()}
                  />
                ) : (
                  <div className="card stack">
                    <AiStatusNote
                      state={status.state}
                      checking={status.checking}
                      onCheckAgain={status.checkAgain}
                      inAsk
                    />
                    <Link to="/settings/ai">Settings → AI</Link>
                  </div>
                )}
                {status.state.kind === 'ready' && <Footer model={modelLabel(status.state.model)} />}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/** Which model answers, and whether it reads the journal (design §5.1). */
function Footer({ model }: { model: string }) {
  const journal = useSettings()['ai.journal_access'];
  return (
    <p className="small muted">
      {model} on this computer · Journal: {journal ? 'on' : 'off'} (
      <Link to="/settings/ai">Settings → AI</Link>)
    </p>
  );
}

/** Questions to try in an empty chat, picked from what the user has (design §5.1). */
function Examples({ disabled, onAsk }: { disabled: boolean; onAsk: (question: string) => void }) {
  const journal = useSettings()['ai.journal_access'];
  const habits = useHabits();
  const goals = useGoals();
  const accounts = useAccounts();
  if (habits.isPending || goals.isPending || accounts.isPending) return null;
  const questions = exampleQuestions({
    habits: habits.data ?? [],
    goals: goals.data ?? [],
    accounts: accounts.data ?? [],
    journal,
  });
  return (
    <div className="stack-sm">
      <p className="muted">Ask about your life in plain words. For example:</p>
      <ul className="plain ask-examples" aria-label="Example questions">
        {questions.map((q) => (
          <li key={q}>
            <button type="button" className="secondary" disabled={disabled} onClick={() => onAsk(q)}>
              {q}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Shown until either button is used, once the companion is first ready (AI-4). */
function FirstUseNote() {
  const { settings, loaded } = useSettingsState();
  const set = useSetSetting();
  const navigate = useNavigate();
  if (!loaded || settings['ai.intro_seen']) return null;
  const seen = () => set.mutate({ key: 'ai.intro_seen', value: true });
  return (
    <aside className="card stack-sm" aria-label="About the companion">
      <p>
        Answers are written by a model running on your computer, from numbers Life DB works out. Nothing
        leaves this computer.{' '}
        {settings['ai.journal_access']
          ? 'The companion can read your journal, except the entries you keep from it. You can change that in Settings → AI.'
          : "The companion can't read your journal right now. You can let it in Settings → AI, and keep single entries private."}
      </p>
      <div className="row">
        <button type="button" onClick={seen}>
          OK
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            seen();
            void navigate('/settings/ai');
          }}
        >
          Open settings
        </button>
      </div>
    </aside>
  );
}
