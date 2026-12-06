import { Link } from 'react-router-dom';
import { TREND_ARROWS, whatChangedSentence } from './trendText';
import type { Trend } from '@/domain/services/trends';
import type { Habit } from '@/domain/types';

/**
 * TRND-4: the habits that changed most in the last 30 days against the 90 before, one plain
 * sentence each with both numbers. Independent of the period picked below it.
 */
export function WhatChanged({ trends, habits }: { trends: Trend[]; habits: ReadonlyMap<string, Habit> }) {
  return (
    <section className="card stack-xs what-changed" aria-labelledby="what-changed">
      <h2 id="what-changed">What changed</h2>
      {trends.length === 0 ? (
        <p className="small muted">No big changes in the last 30 days.</p>
      ) : (
        <ul className="plain stack-xs">
          {trends.map((t) => {
            const h = habits.get(t.habitId)!;
            return (
              <li key={t.habitId}>
                <span aria-hidden>{TREND_ARROWS[t.status as 'up' | 'down']} </span>
                <Link to={`/habits/${h.id}#history`}>{h.name}</Link>: {whatChangedSentence(h, t)}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
