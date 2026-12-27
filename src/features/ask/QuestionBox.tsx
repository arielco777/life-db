import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { UUID } from '@/domain/types';

/** Longest question (AI-6). */
export const MAX_QUESTION = 1000;

/**
 * The question box (AI-6): Enter asks, Shift+Enter starts a new line. It stays editable
 * while an answer is being written, but only Stop works then.
 */
export function QuestionBox({
  chatId,
  busyChat,
  onAsk,
  onStop,
}: {
  chatId: UUID | undefined;
  /** The chat an answer is being written in, if any. */
  busyChat: UUID | undefined;
  /** Resolves to false when the question couldn't be asked, which keeps it in the box. */
  onAsk: (question: string) => Promise<boolean>;
  onStop: () => void;
}) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const canSend = !busyChat && !sending && !!text.trim();

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    const asked = await onAsk(text.trim());
    setSending(false);
    if (asked) setText('');
  };

  return (
    <form
      className="ask-box"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <textarea
        aria-label="Your question"
        placeholder="Ask about your habits, goals, money…"
        rows={2}
        autoFocus
        maxLength={MAX_QUESTION}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // Enter also confirms a word in an input method: that one isn't a question yet.
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          void send();
        }}
      />
      {busyChat ? (
        <button type="button" className="secondary" onClick={onStop}>
          Stop
        </button>
      ) : (
        <button type="submit" disabled={!canSend}>
          Ask
        </button>
      )}
      {busyChat && busyChat !== chatId && (
        <p className="small muted ask-elsewhere">
          An answer is being written in <Link to={`/ask/${busyChat}`}>another chat</Link>.
        </p>
      )}
    </form>
  );
}
