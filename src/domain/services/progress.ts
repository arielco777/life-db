import type { Goal } from '../types';
import { formatNumber, formatPercent } from './format';
import { formatAmount } from './money';

/** A goal's progress (GOAL-4), whatever its mode. */
export interface GoalProgress {
  /** 0–1 for the progress bar, or null when there's nothing to measure yet. */
  ratio: number | null;
  /** Short text for lists and bars: "2/5", "40%", "7 / 20 books". */
  label: string;
}

type ProgressInput = Pick<
  Goal,
  'progressMode' | 'progressManual' | 'progressCurrent' | 'progressTarget' | 'progressUnit' | 'milestones'
> &
  Partial<Pick<Goal, 'accountBalanceCents'>>;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/**
 * - `milestones`: completed / total milestones. No milestones yet → no ratio.
 * - `manual`: the percentage the user set (unset counts as 0%).
 * - `numeric`: current / target, capped at 100% for the bar; the label keeps the real
 *   numbers, so going past the target still shows ("23 / 20 books").
 * - `account`: the linked accounts' balance / the target amount (SAV-2).
 */
export function goalProgress(goal: ProgressInput, locale?: string): GoalProgress {
  switch (goal.progressMode) {
    case 'milestones': {
      const total = goal.milestones.length;
      if (total === 0) return { ratio: null, label: 'No milestones yet' };
      const done = goal.milestones.filter((m) => m.completedAt).length;
      return { ratio: done / total, label: `${done}/${total}` };
    }
    case 'manual': {
      const ratio = clamp01((goal.progressManual ?? 0) / 100);
      return { ratio, label: formatPercent(ratio, locale) };
    }
    case 'numeric': {
      const target = goal.progressTarget;
      if (!target || target <= 0) return { ratio: null, label: 'No target set' };
      const current = goal.progressCurrent ?? 0;
      const unit = goal.progressUnit ? ` ${goal.progressUnit}` : '';
      return {
        ratio: clamp01(current / target),
        label: `${formatNumber(current, 2, locale)} / ${formatNumber(target, 2, locale)}${unit}`,
      };
    }
    case 'account': {
      // SAV-2: "$6,240.00 of $10,000.00". A balance below zero shows as no progress.
      const target = goal.progressTarget;
      const cents = goal.accountBalanceCents ?? 0;
      if (!target || target <= 0) return { ratio: null, label: 'No target set' };
      return {
        ratio: clamp01(cents / 100 / target),
        label: `${formatAmount(cents)} of ${formatAmount(Math.round(target * 100))}`,
      };
    }
  }
}
