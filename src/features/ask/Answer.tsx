import { unsupportedNumbers } from '@/domain/services/ai/numbers';
import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { parseCitations } from '@/domain/services/ai/citations';
import type { AiExcerpt, AiMessage, AiSource } from '@/domain/types';
import { useFormatDate } from '@/features/settings/hooks';

export const GONE_EXCERPT = "A journal entry that's no longer available";

/** A fact or journal excerpt as the page shows it; no link once its entry is unavailable. */
export interface ShownSource {
  n: number;
  text: string;
  link?: string;
}

/** Everything an answer was given, in citation order (AI-12, AI-16). */
export function useShownSources(): (m: { sources: AiSource[]; excerpts: AiExcerpt[] }) => ShownSource[] {
  const formatDate = useFormatDate();
  return ({ sources, excerpts }) =>
    [
      ...sources,
      ...excerpts.map((e) =>
        e.available
          ? {
              n: e.n,
              text: `Journal, ${formatDate(e.entryDate)}${e.title ? `, “${e.title}”` : ''}: ${e.text}`,
              link: `/journal/${e.entryId}`,
            }
          : { n: e.n, text: GONE_EXCERPT },
      ),
    ].sort((a, b) => a.n - b.n);
}

/** An answer's text with its citations as links to what they cite (AI-12). */
export function AnswerText({ text, sources }: { text: string; sources: ShownSource[] }) {
  const byNumber = new Map(sources.map((s) => [s.n, s]));
  return (
    <div className="ask-text">
      {parseCitations(text, sources.length).map((part, i) =>
        'text' in part ? (
          <Fragment key={i}>{part.text}</Fragment>
        ) : (
          <span key={i} className="ask-cite">
            [
            {part.cite.map((n, at) => {
              const s = byNumber.get(n);
              return (
                <Fragment key={n}>
                  {at > 0 && ', '}
                  {s?.link ? (
                    <Link to={s.link} aria-label={`source ${n}: ${s.text}`} title={s.text}>
                      {n}
                    </Link>
                  ) : (
                    <span title={s?.text}>{n}</span>
                  )}
                </Fragment>
              );
            })}
            ]
          </span>
        ),
      )}
    </div>
  );
}

/** Every fact and excerpt an answer was given, folded, to check its numbers (AI-12). */
export function BasedOn({ sources }: { sources: ShownSource[] }) {
  if (!sources.length) return null;
  return (
    <details className="ask-sources small">
      <summary>Based on {sources.length === 1 ? '1 source' : `${sources.length} sources`}</summary>
      <ul className="plain">
        {sources.map((s) => (
          <li key={s.n}>
            <span className="muted">[{s.n}]</span>{' '}
            {s.link ? <Link to={s.link}>{s.text}</Link> : <span className="muted">{s.text}</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}

export const UNCHECKED_NUMBERS_TEXT = 'Some numbers here aren’t in the sources. Check them in Based on.';

/**
 * Whether a finished answer states numbers that neither its sources nor its question contain
 * (AI-12). A hint only; the answer isn't changed. Not shown once a cited entry is gone, since
 * there's nothing left to check against.
 */
export function hasUncheckedNumbers(answer: string, sources: ShownSource[], question: string): boolean {
  if (sources.some((s) => s.text === GONE_EXCERPT)) return false;
  return unsupportedNumbers(answer, [question, ...sources.map((s) => s.text)]).length > 0;
}

/** What the answer's end needs besides its text. */
export const wasStopped = (m: AiMessage) => m.kind === 'text' && m.status === 'stopped';
