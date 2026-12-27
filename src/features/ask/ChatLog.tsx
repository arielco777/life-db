import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  AnswerText,
  BasedOn,
  hasUncheckedNumbers,
  UNCHECKED_NUMBERS_TEXT,
  useShownSources,
  wasStopped,
} from './Answer';
import { JOURNAL_OFF_TEXT, STEP_TEXT, type AskRun } from '@/app/askRunner';
import type { AiMessage, AiOption } from '@/domain/types';

/** Closer to the end than this, the page follows an answer as it's written. */
const FOLLOW_PX = 160;

/**
 * A chat's messages and the answer being written (AI-6, AI-12, AI-13). The log announces
 * what's added; the live answer is marked busy, so it's read once, when it's done, not
 * word by word (NFR-54).
 */
export function ChatLog({
  messages,
  run,
  canAsk,
  onChoose,
  onRetry,
}: {
  messages: AiMessage[];
  /** The answer being written in this chat, if any. */
  run: AskRun | null;
  /** False while an answer is being written anywhere, or the companion isn't ready. */
  canAsk: boolean;
  onChoose: (message: AiMessage, option: AiOption) => void;
  onRetry: (message: AiMessage) => void;
}) {
  const shown = useShownSources();
  const end = useRef<HTMLDivElement>(null);
  const seen = useRef(0);
  const count = messages.length;
  useEffect(() => {
    const page = end.current?.closest('.page');
    if (!page) return;
    const added = count !== seen.current;
    seen.current = count;
    if (added || page.scrollHeight - page.scrollTop - page.clientHeight < FOLLOW_PX)
      page.scrollTop = page.scrollHeight;
  }, [count, run?.text, run?.step]);

  return (
    <>
      <div role="log" aria-label="Conversation" aria-live="polite" className="ask-log">
        {messages.map((m, i) => {
          const last = i === count - 1 && !run;
          if (m.role === 'user')
            return (
              <article key={m.id} aria-label="You" className="ask-question">
                {m.content}
              </article>
            );
          const sources = shown(m);
          const failed = m.kind === 'error' || m.kind === 'notice' || m.status !== 'done';
          return (
            <article key={m.id} aria-label="Companion" className="ask-answer stack-sm">
              {m.content && <AnswerText text={m.content} sources={sources} />}
              {m.kind === 'text' &&
                m.status === 'done' &&
                hasUncheckedNumbers(
                  m.content,
                  sources,
                  messages[i - 1]?.role === 'user' ? messages[i - 1]!.content : '',
                ) && <p className="small muted">{UNCHECKED_NUMBERS_TEXT}</p>}
              {wasStopped(m) && <p className="small muted">Stopped</p>}
              {m.kind === 'clarify' && (
                <div className="row">
                  {m.options.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      className="secondary"
                      disabled={!last || !canAsk}
                      onClick={() => onChoose(m, o)}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              )}
              <BasedOn sources={sources} />
              {last && failed && (
                <div className="row">
                  {m.kind === 'notice' && m.content === JOURNAL_OFF_TEXT && (
                    <Link to="/settings/ai" className="button">
                      Open settings
                    </Link>
                  )}
                  <button type="button" className="secondary" disabled={!canAsk} onClick={() => onRetry(m)}>
                    Try again
                  </button>
                </div>
              )}
            </article>
          );
        })}
        {run?.text && (
          <article aria-label="Companion" aria-busy="true" className="ask-answer">
            <AnswerText text={run.text} sources={run.sources} />
          </article>
        )}
      </div>
      <p role="status" className="small muted ask-step">
        {run && STEP_TEXT[run.step]}
      </p>
      <div ref={end} />
    </>
  );
}
