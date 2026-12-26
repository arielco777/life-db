import { measurePhrase, measureText } from '@/features/analytics/trendText';
import { monthTitle } from '@/features/month/labels';
import type { TimelineItem, TimelineKind } from '@/domain/services/timeline';
import type { Habit, ISODate } from '@/domain/types';

/**
 * Words for the timeline (TIME-3..7). The facts come from `timeline.ts`; this only formats
 * them (NFR-36).
 */

/** A piece of a sentence: plain text, a link to the subject's page, or a name in bold. */
export type Part = string | { text: string; to: string } | { strong: string };

/** The kind marker: a word, with a symbol that's only decoration (NFR-37). */
export const KIND_LABELS: Record<TimelineKind, { word: string; symbol: string }> = {
  event: { word: 'Event', symbol: '✦' },
  goal: { word: 'Goal', symbol: '◎' },
  habit: { word: 'Habit', symbol: '✓' },
  record: { word: 'Record', symbol: '★' },
  change: { word: 'Change', symbol: '∿' },
};

export type TextHabit = Pick<Habit, 'id' | 'name' | 'type' | 'unit' | 'ratingScale'>;

/**
 * The item's sentence. `habits` describes the habits of record and change items; `fmt`
 * formats a date in the user's format. Null when the item's habit isn't known.
 */
export function timelineSentence(
  item: TimelineItem,
  habits: ReadonlyMap<string, TextHabit>,
  fmt: (d: ISODate) => string,
): Part[] | null {
  switch (item.kind) {
    case 'event': {
      const link = { text: item.name, to: `/events/${item.eventId}` };
      const when = item.ongoing
        ? `since ${fmt(item.from)}`
        : item.to
          ? `${fmt(item.from)} – ${fmt(item.to)}`
          : fmt(item.from);
      return [link, ` · ${when}`];
    }
    case 'goal': {
      const link = { text: item.title, to: `/goals/${item.goalId}` };
      if (item.what === 'milestone') return [{ strong: item.milestone }, ' · milestone of ', link];
      return [item.what === 'started' ? 'Started ' : 'Completed ', link];
    }
    case 'habit': {
      const verb = { started: 'Started ', ended: 'Ended ', archived: 'Archived ' }[item.what];
      return [verb, { text: item.name, to: `/habits/${item.habitId}` }];
    }
    case 'record': {
      const h = habits.get(item.habitId);
      if (!h) return null;
      const link = { text: h.name, to: `/habits/${h.id}#history` };
      switch (item.what) {
        case 'streak': {
          const unit = `${item.unit}${item.length === 1 ? '' : 's'}`;
          return ['Longest ', link, ` streak: ${item.length} ${unit}, ${fmt(item.from)} – ${fmt(item.date)}`];
        }
        case 'day':
          return [`${cap(item.label)} `, link, ` day: ${measureText(h, item.value)}`];
        case 'month':
          return [`${cap(item.label)} `, link, ` month: ${measurePhrase(h, item.measure)}`];
      }
      break;
    }
    case 'change': {
      const h = habits.get(item.habitId);
      if (!h) return null;
      const now = measureText(h, item.value);
      const before = measureText(h, item.baseline);
      const month = monthTitle(item.month);
      const what =
        h.type === 'boolean'
          ? `done ${now} of scheduled days in ${month}`
          : h.type === 'duration'
            ? `${now} a day in ${month}`
            : `${now} a day on average in ${month}`;
      const target =
        item.towardTarget === null
          ? ''
          : item.towardTarget
            ? ', toward your target'
            : ', away from your target';
      return [
        { text: h.name, to: `/habits/${h.id}#history` },
        `: ${what}, ${item.direction} from ${before} in the 3 months before${target}.`,
      ];
    }
  }
}

/** The sentence as plain text, for tests and labels. */
export const plainText = (parts: readonly Part[]): string =>
  parts.map((p) => (typeof p === 'string' ? p : 'text' in p ? p.text : p.strong)).join('');

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
