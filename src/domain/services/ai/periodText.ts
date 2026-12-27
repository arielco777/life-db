import type { DateRange } from '../../repositories';
import type { ISODate } from '../../types';
import { addDays, addMonths, endOfMonth, endOfWeek, monthOf, startOfWeek } from '../dates';
import type { WeekStart } from '../schedule';

/**
 * Periods named in a question's own words (AI-9). Small local models rarely return a period
 * in their JSON, and get dates wrong when they do, so the common English phrases are read
 * here, from the logical today, and win over the model's guess. English only, like the app.
 */

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
/** Northern-hemisphere meteorological seasons: first month and length. */
const SEASONS: Record<string, number> = { spring: 3, summer: 6, autumn: 9, fall: 9, winter: 12 };
const UNIT_DAYS = { day: 1, week: 7, month: 30, year: 365 } as const;
const NUMBERS: Record<string, number> = {
  a: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
};

const year = (d: ISODate) => Number(d.slice(0, 4));
const pad = (n: number) => String(n).padStart(2, '0');
const monthRange = (y: number, m: number): DateRange => {
  const from = `${y}-${pad(m)}-01`;
  return { from, to: endOfMonth(from) };
};
const clampToToday = (r: DateRange, today: ISODate): DateRange => ({
  from: r.from,
  to: r.to > today ? today : r.to,
});

/** The named period: the last month or season with that name that has begun. */
function namedMonth(m: number, today: ISODate, lastYear: boolean): DateRange {
  let y = year(today);
  if (lastYear || `${y}-${pad(m)}-01` > today) y -= 1;
  return monthRange(y, m);
}

/** The season with that name that has begun; `ended`: the latest one that is over. */
function season(name: string, today: ISODate, ended: boolean): DateRange {
  const first = SEASONS[name]!;
  const range = (y: number): DateRange => {
    const from = `${y}-${pad(first)}-01`;
    return { from, to: endOfMonth(`${addMonths(monthOf(from), 2)}-01`) };
  };
  let y = year(today);
  // Winter starts in December and runs into the next year.
  if (first === 12 && today.slice(5, 7) <= '02') y -= 1;
  if (range(y).from > today || (ended && range(y).to >= today)) y -= 1;
  return range(y);
}

/**
 * The period the question names, or null when it names none. Ranges end today at the latest.
 * "last week" is the whole calendar week before this one; "the last 2 weeks" counts back.
 */
export function periodFromText(question: string, today: ISODate, weekStart: WeekStart): DateRange | null {
  const q = question.toLowerCase().replace(/[’']/g, '');
  const has = (re: RegExp) => re.test(q);

  // "the last 3 weeks", "past 10 days", "last two months"
  const counted = q.match(
    /\b(?:last|past|previous)\s+(\d+|a|one|two|three|four|five|six|seven|eight|nine|ten|twelve)\s+(day|week|month|year)s?\b/,
  );
  if (counted) {
    const n = Number(counted[1]) || NUMBERS[counted[1]!] || 1;
    const days = Math.min(3650, n * UNIT_DAYS[counted[2] as keyof typeof UNIT_DAYS]);
    return { from: addDays(today, -(days - 1)), to: today };
  }
  if (has(/\btoday\b|\btonight\b/)) return { from: today, to: today };
  if (has(/\byesterday\b/)) return { from: addDays(today, -1), to: addDays(today, -1) };

  const thisWeek = { from: startOfWeek(today, weekStart), to: today };
  if (has(/\b(?:last|past|previous)\s+weekend\b/)) {
    // The latest Saturday–Sunday that has fully or partly passed, before this week's.
    let sat = addDays(today, -1);
    while (new Date(`${sat}T00:00:00Z`).getUTCDay() !== 6) sat = addDays(sat, -1);
    return { from: sat, to: addDays(sat, 1) > today ? today : addDays(sat, 1) };
  }
  if (has(/\bthis\s+weekend\b/)) {
    // Only once it has begun; before Saturday there's nothing in it yet.
    const day = new Date(`${today}T00:00:00Z`).getUTCDay();
    if (day === 6) return { from: today, to: today };
    if (day === 0) return { from: addDays(today, -1), to: today };
    return null;
  }
  if (has(/\b(?:last|past|previous)\s+week\b/)) {
    const from = addDays(thisWeek.from, -7);
    return { from, to: endOfWeek(from, weekStart) };
  }
  if (has(/\bthis\s+week\b/)) return thisWeek;
  if (has(/\b(?:last|past|previous)\s+month\b/)) {
    const from = `${addMonths(monthOf(today), -1)}-01`;
    return { from, to: endOfMonth(from) };
  }
  if (has(/\bthis\s+month\b/)) return { from: `${monthOf(today)}-01`, to: today };
  // Seasons and months before whole years: "June last year" is June.
  const lastYear = has(/\blast\s+year\b/);
  for (const name of Object.keys(SEASONS)) {
    if (has(new RegExp(`\\blast\\s+${name}\\b`))) return season(name, today, true);
    if (has(new RegExp(`\\b${name}\\b`))) return clampToToday(season(name, today, lastYear), today);
  }
  for (const [i, name] of MONTHS.entries()) {
    // "may" is also a verb: only "in May", "of May", "May 2026" and the like count.
    const re =
      name === 'may' ? /\b(?:in|during|of|since|for)\s+may\b|\bmay\s+\d{4}\b/ : new RegExp(`\\b${name}\\b`);
    if (has(re)) {
      const y = q.match(new RegExp(`\\b${name}\\s+(\\d{4})\\b`));
      return clampToToday(y ? monthRange(Number(y[1]), i + 1) : namedMonth(i + 1, today, lastYear), today);
    }
  }
  if (has(/\b(?:last|past|previous)\s+year\b/))
    return { from: `${year(today) - 1}-01-01`, to: `${year(today) - 1}-12-31` };
  if (has(/\bthis\s+year\b/)) return { from: `${year(today)}-01-01`, to: today };
  return null;
}

/** The phrases above with their dates, for the route prompt (models copy dates better than they count). */
export function periodHints(today: ISODate, weekStart: WeekStart): string[] {
  const out: string[] = [];
  for (const phrase of [
    'today',
    'yesterday',
    'this week',
    'last week',
    'last weekend',
    'this month',
    'last month',
    'this year',
    'last year',
  ]) {
    const r = periodFromText(phrase, today, weekStart)!;
    out.push(`"${phrase}" = ${r.from} to ${r.to}`);
  }
  return out;
}
