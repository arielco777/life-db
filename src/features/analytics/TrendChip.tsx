import { TREND_ARROWS, TREND_WINDOWS_TEXT, targetNote, trendHeadline } from './trendText';
import type { Trend } from '@/domain/services/trends';
import type { Habit } from '@/domain/types';

/**
 * A habit's trend in words with an arrow, never color alone (TRND-3):
 * "↗ Up 12% · last 30 days vs the 90 before · toward your target".
 */
export function TrendChip({ habit, trend }: { habit: Pick<Habit, 'type'>; trend: Trend }) {
  const headline = trendHeadline(habit, trend);
  if (!headline) return <span className="small muted trend-chip">Trend: not enough data yet</span>;
  const note = targetNote(trend);
  return (
    <span className={`small trend-chip trend-${trend.status}`}>
      <span aria-hidden>{TREND_ARROWS[trend.status as keyof typeof TREND_ARROWS]} </span>
      <strong>{headline}</strong> · {TREND_WINDOWS_TEXT}
      {note && ` · ${note}`}
    </span>
  );
}
