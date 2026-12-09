import { formatDuration, formatNumber, formatPercent } from '@/domain/services/format';
import { BASELINE_DAYS, RECENT_DAYS, trendChange, type Trend } from '@/domain/services/trends';
import type { Habit } from '@/domain/types';

/**
 * Words for trends (TRND-3, TRND-4). The numbers come from `trends.ts`; this only formats
 * them, so the facts stay reusable (NFR-23).
 */

export const TREND_ARROWS = { up: '↗', down: '↘', steady: '→' } as const;

export const TREND_WINDOWS_TEXT = `last ${RECENT_DAYS} days vs the ${BASELINE_DAYS} before`;

/**
 * "Up 12%", "Down 14 points", "Up from none", "Steady"; null without enough data.
 * Yes/no habits change in points of completion; the others relative to before.
 */
export function trendHeadline(habit: Pick<Habit, 'type'>, t: Trend): string | null {
  if (t.status === 'not-enough-data') return null;
  if (t.status === 'steady') return 'Steady';
  const word = t.status === 'up' ? 'Up' : 'Down';
  const change = trendChange(habit, t);
  if ('points' in change) return `${word} ${Math.abs(change.points)} points`;
  if (change.relative === null) return `${word} from none`;
  return `${word} ${formatPercent(Math.abs(change.relative))}`;
}

/** ", toward your target" / ", away from your target" when there's a target and a change. */
export const targetNote = (t: Trend) =>
  t.towardTarget === null ? '' : t.towardTarget ? 'toward your target' : 'away from your target';

/** A habit's measure in words: "48%", "6.4 h", "32m", "7.2 / 10". */
export function measureText(habit: Pick<Habit, 'type' | 'unit' | 'ratingScale'>, v: number): string {
  switch (habit.type) {
    case 'boolean':
      return formatPercent(v);
    case 'duration':
      return formatDuration(v);
    case 'rating':
      return `${formatNumber(v, 1)} / ${habit.ratingScale?.max ?? 10}`;
    case 'number':
      return habit.unit ? `${formatNumber(v, 1)} ${habit.unit}` : formatNumber(v, 1);
  }
}

/**
 * TRND-4's sentence, without the habit's name (shown as a link before it):
 * "done 48% of scheduled days in the last 30 days, down from 62%."
 */
export function whatChangedSentence(habit: Pick<Habit, 'type' | 'unit' | 'ratingScale'>, t: Trend): string {
  const r = measureText(habit, t.recent.measure.value ?? 0);
  const b = measureText(habit, t.baseline.measure.value ?? 0);
  const dir = t.status === 'up' ? 'up' : 'down';
  const recent = `in the last ${RECENT_DAYS} days`;
  switch (habit.type) {
    case 'boolean':
      return `done ${r} of scheduled days ${recent}, ${dir} from ${b}.`;
    case 'duration':
      return `${r} a day ${recent}, ${dir} from ${b}.`;
    default:
      return `${r} a day on average ${recent}, ${dir} from ${b}.`;
  }
}

/**
 * A habit's measure as a short phrase (PACE-7): "done 70% of scheduled days",
 * "averaged 24 pages", "averaged 32m a day", "averaged 7.2 / 10"; "nothing logged" without one.
 */
export function measurePhrase(habit: Pick<Habit, 'type' | 'unit' | 'ratingScale'>, v: number | null): string {
  if (v === null) return 'nothing logged';
  const m = measureText(habit, v);
  switch (habit.type) {
    case 'boolean':
      return `done ${m} of scheduled days`;
    case 'duration':
      return `averaged ${m} a day`;
    default:
      return `averaged ${m}`;
  }
}

/** "↘ down from 85%", "↗ up from 20 pages", "→ steady"; null without enough data (PACE-7). */
export function trendFromText(habit: Pick<Habit, 'type' | 'unit' | 'ratingScale'>, t: Trend): string | null {
  if (t.status === 'not-enough-data') return null;
  if (t.status === 'steady') return `${TREND_ARROWS.steady} steady`;
  const word = t.status === 'up' ? 'up' : 'down';
  return `${TREND_ARROWS[t.status]} ${word} from ${measureText(habit, t.baseline.measure.value ?? 0)}`;
}
