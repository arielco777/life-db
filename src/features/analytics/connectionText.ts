import type { Comparison, ConnectionRules, FactorDays } from '@/domain/services/connections';
import { formatDuration, formatNumber, formatPercent } from '@/domain/services/format';
import type { Habit, UUID } from '@/domain/types';

/**
 * Words for connections (CORR-7, CORR-9). The facts come from `connections.ts`; this only
 * formats them (NFR-28). A sentence is a list of parts so the page can render habit names
 * as links and factor names in bold; `partsText` gives the plain string.
 */

export type Part = string | { habit: Habit } | { strong: string };

export interface ConnectionNames {
  habit(id: UUID): Habit | undefined;
  tag(id: UUID): string | undefined;
}

type Shown = Pick<Habit, 'type' | 'unit' | 'ratingScale'>;

/** One value of a habit: "7.4", "6.5 h", "1h 30m", "85%" (yes/no: a completion rate). */
export function valueText(habit: Shown, v: number): string {
  switch (habit.type) {
    case 'boolean':
      return formatPercent(v);
    case 'duration':
      return formatDuration(v);
    case 'rating':
      return formatNumber(v, 1);
    case 'number':
      return habit.unit ? `${formatNumber(v, 1)} ${habit.unit}` : formatNumber(v, 1);
  }
}

/** "Same day", "Next day", "3 days later" (CORR-3: any lag in the rules' list). */
export const timingLabel = (lag: number): string =>
  lag === 0 ? 'Same day' : lag === 1 ? 'Next day' : `${lag} days later`;

/** "On days ", "The day after ", "3 days after ". */
const lead = (lag: number) => (lag === 0 ? 'On days ' : lag === 1 ? 'The day after ' : `${lag} days after `);

const factorName = (f: FactorDays, names: ConnectionNames): Part | null => {
  switch (f.ref.kind) {
    case 'habit': {
      const h = names.habit(f.ref.habitId);
      return h ? { habit: h } : null;
    }
    case 'event':
      return { strong: f.name ?? f.ref.name };
    case 'tag': {
      const t = names.tag(f.ref.tagId);
      return t === undefined ? null : { strong: `#${t}` };
    }
  }
};

/** CORR-9's "with" phrase: "On days you did Exercise", "The day after more than 2 cups of Coffee". */
function withPhrase(f: FactorDays, lag: number, names: ConnectionNames): Part[] | null {
  const name = factorName(f, names);
  if (!name) return null;
  switch (f.split) {
    case 'done':
      return [`${lead(lag)}you did `, name];
    case 'target': {
      const h = names.habit((f.ref as { habitId: UUID }).habitId)!;
      const op = h.target?.op === 'at_most' ? 'at most' : 'at least';
      const when = lag === 0 ? 'On days ' : lead(lag);
      return [when, name, ` met its target (${op} ${valueText(h, f.threshold ?? 0)})`];
    }
    case 'median': {
      const h = names.habit((f.ref as { habitId: UUID }).habitId)!;
      const t = valueText(h, f.threshold ?? 0);
      // Amounts read "more than 2 cups of Coffee"; ratings and bare numbers "Energy was above 6".
      if (h.type === 'duration' || (h.type === 'number' && h.unit))
        return [lag === 0 ? `On days with more than ${t} of ` : `${lead(lag)}more than ${t} of `, name];
      return [lead(lag), name, ` was above ${t}`];
    }
    case 'event':
      return lag === 0 ? ['During ', name] : [`${lead(lag)}a day of `, name];
    case 'tag':
      return [lag === 0 ? 'On days your journal is tagged ' : `${lead(lag)}your journal was tagged `, name];
  }
}

/** CORR-9's "without" phrase. */
const withoutPhrase = (f: FactorDays): string =>
  f.split === 'target' ? 'days it didn’t' : f.split === 'tag' ? 'other journal days' : 'other days';

/** ", closer to your target" / ", further from your target" when the outcome has one. */
export const targetPart = (c: Comparison): string =>
  c.closerToTarget === null
    ? ''
    : c.closerToTarget
      ? ' · closer to your target'
      : ' · further from your target';

/**
 * The sentence (CORR-7, CORR-9): "On days you did Exercise, Mood averaged 7.4, compared with
 * 6.3 on other days (42 vs 38 days)." Null when a name is gone (a deleted habit or tag).
 */
export function connectionSentence(c: Comparison, names: ConnectionNames): Part[] | null {
  const outcome = names.habit(c.outcomeId);
  const opening = withPhrase(c.factor, c.lag, names);
  if (!outcome || !opening) return null;
  const w = c.with.average === null ? '–' : valueText(outcome, c.with.average);
  const o = c.without.average === null ? '–' : valueText(outcome, c.without.average);
  const counts = ` (${c.with.days} vs ${c.without.days} days)${targetPart(c)}.`;
  const rest = `, compared with ${o} on ${withoutPhrase(c.factor)}${counts}`;
  return outcome.type === 'boolean'
    ? [...opening, ', you did ', { habit: outcome }, ` on ${w} of scheduled days`, rest]
    : [...opening, ', ', { habit: outcome }, ` averaged ${w}`, rest];
}

export const partsText = (parts: readonly Part[]): string =>
  parts.map((p) => (typeof p === 'string' ? p : 'habit' in p ? p.habit.name : p.strong)).join('');

/** How big the difference is, in the habit's own terms: "25 points", "12%", "12% of the scale". */
export function differenceText(outcome: Pick<Habit, 'type'>, score: number): string {
  if (outcome.type === 'boolean') return `${Math.round(score * 100)} points`;
  if (outcome.type === 'rating') return `${formatPercent(score)} of the scale`;
  return formatPercent(score);
}

/** The verdict (CORR-8) as its word and its detail: "Connection" · "a difference of 12%". */
export function verdict(
  c: Comparison,
  outcome: Pick<Habit, 'type'>,
  rules: ConnectionRules,
): { word: string; detail: string } {
  switch (c.status) {
    case 'connection':
      return { word: 'Connection', detail: `a difference of ${differenceText(outcome, c.score!)}` };
    case 'no-clear-connection':
      return { word: 'No clear connection', detail: `a difference of ${differenceText(outcome, c.score!)}` };
    case 'not-enough-data':
      return {
        word: 'Not enough data',
        detail: `${c.with.days} and ${c.without.days} days, ${rules.minDaysEachSide} needed on each side`,
      };
  }
}

/** "Connection · a difference of 12%", "Not enough data · 9 and 31 days, 14 needed on each side". */
export function verdictText(c: Comparison, outcome: Pick<Habit, 'type'>, rules: ConnectionRules): string {
  const v = verdict(c, outcome, rules);
  return `${v.word} · ${v.detail}`;
}

/** The factor's name alone: "Exercise", "Vacation", "#stressed". */
export function factorLabel(f: FactorDays, names: ConnectionNames): string {
  const p = factorName(f, names);
  return p === null ? '' : typeof p === 'string' ? p : 'habit' in p ? p.habit.name : p.strong;
}
