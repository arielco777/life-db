import { factText, type FactTextContext } from './factText';
import type { DateRange } from '@/domain/repositories';
import type { Fact } from '@/domain/services/ai/facts';
import { formatAmount } from '@/domain/services/money';
import { measurePhrase } from '@/features/analytics/trendText';
import type { ISODate } from '@/domain/types';

/** At most this many figures in the line (design §4.6). */
export const MAX_FIGURES = 4;

/** A fact's figure in a few words and the days it covers, or null when it has none to show. */
function figure(fact: Fact): { text: string; range: DateRange } | null {
  switch (fact.kind) {
    case 'measure':
      return fact.measure.value === null
        ? null
        : { text: `${fact.habit.name} ${measurePhrase(fact.habit, fact.measure.value)}`, range: fact.range };
    case 'duties': {
      const parts = [
        fact.onTime && `${fact.onTime} done on time`,
        fact.late && `${fact.late} done late`,
        fact.missed && `${fact.missed} missed`,
      ].filter(Boolean);
      return parts.length ? { text: `Duties: ${parts.join(', ')}`, range: fact.range } : null;
    }
    case 'money_period': {
      const parts = [
        fact.incomeCents && `${formatAmount(fact.incomeCents)} in`,
        fact.expenseCents && `${formatAmount(fact.expenseCents)} spent`,
      ].filter(Boolean);
      return parts.length ? { text: `Money: ${parts.join(', ')}`, range: fact.range } : null;
    }
    default:
      return null;
  }
}

/**
 * The answer with Life DB's line first, as its own paragraph. A model that starts by writing the
 * line again has that dropped; while `streaming`, what may become such a repeat is held back.
 */
export function withSummary(line: string, answer: string, { streaming = false } = {}): string {
  let rest = answer.trimStart();
  if (rest.startsWith(line)) rest = rest.slice(line.length).trimStart();
  else if (streaming && line.startsWith(rest)) rest = '';
  return `${line}\n\n${rest}`.trimEnd();
}

/**
 * The first line of a period answer, written by Life DB rather than the model (AI-19): the dates
 * and up to `MAX_FIGURES` figures, each citing its source. `facts` are the ones the answer's
 * sources come from, so the numbers match `factSources`. Null when there are no figures.
 *
 * The dates are those the figures cover, as their sources give them: a question about "all
 * time", or a habit started partway through, still gets dates that are true of the figures.
 */
export function periodSummary(
  facts: readonly Fact[],
  ctx: FactTextContext,
): { text: string; sourceNumbers: number[] } | null {
  const shown = facts
    // As `factSources`: a fact that can't be worded has no number.
    .filter((f) => factText(f, ctx))
    .flatMap((f, i) => {
      const found = figure(f);
      return found ? [{ ...found, n: i + 1 }] : [];
    })
    .slice(0, MAX_FIGURES);
  if (!shown.length) return null;
  const from = shown.reduce<ISODate>((d, f) => (f.range.from < d ? f.range.from : d), shown[0]!.range.from);
  const to = shown.reduce<ISODate>((d, f) => (f.range.to > d ? f.range.to : d), shown[0]!.range.to);
  const dates = from === to ? ctx.formatDate(from) : `${ctx.formatDate(from)} – ${ctx.formatDate(to)}`;
  return {
    text: `${dates}: ${shown.map((f) => `${f.text} [${f.n}].`).join(' ')}`,
    sourceNumbers: shown.map((f) => f.n),
  };
}
