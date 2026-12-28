import type { DateRange } from '../../repositories';
import type { ISODate } from '../../types';
import { addDays, addMonths, daysInMonth, endOfMonth, endOfWeek, monthOf, startOfWeek } from '../dates';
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

/** A month by name or short name ("aug", "aug.", "sept"), as one group. */
const MONTH = `(${MONTHS.map((m) => (m === 'may' ? m : m === 'september' ? 'sep(?:t(?:ember)?)?' : `${m.slice(0, 3)}(?:${m.slice(3)})?`)).join('|')})\\b\\.?`;
const YEAR = '(?:,?\\s+(\\d{4})\\b)?';
/** "August 5", "Aug 5th, 2025". */
const MONTH_FIRST = new RegExp(`\\b${MONTH}\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\b${YEAR}`, 'g');
/** "the 5th of August", "on 5 August 2025"; not "my top 5 August expenses". */
const DAY_FIRST = new RegExp(
  `(?:\\b(\\d{1,2})(?:st|nd|rd|th)|\\bon\\s+(\\d{1,2}))\\s+(?:of\\s+)?${MONTH}${YEAR}`,
  'g',
);
/** "the 5th", "the 5th of last month"; not "the 5th time" or "the 2nd week". */
const DAY_ONLY =
  /\bthe\s+(\d{1,2})(?:st|nd|rd|th)\b(?:\s+(?:of\s+)?(last|this|the)\s+month\b)?(?=\s*(?:$|[?.!,;:]|(?:and|or|but)\b))/g;
/** Words before or after a date that make it one end of a longer period. */
const OPEN_BEFORE = /\b(?:since|from|after|before|until|till|through|between|to|by)\s+(?:on\s+)?(?:the\s+)?$/;
const OPEN_AFTER = /^\s*(?:[-–—]|(?:to|through|until|till|onwards?)\b)/;

/** The date, or null when there's no such day ("Feb 30"). */
function realDate(y: number, m: number, d: number): ISODate | null {
  const month = `${y}-${pad(m)}`;
  return d >= 1 && d <= daysInMonth(month) ? `${month}-${pad(d)}` : null;
}

/**
 * The one day the question names, or null. Without a year it's the latest such day that isn't
 * after today: "Aug 20" on Aug 14 is last year's, "the 20th" is last month's. Several dates, or
 * one end of a longer period ("since Aug 5", "Aug 5–9"), aren't one day.
 */
function namedDay(q: string, today: ISODate): ISODate | null {
  const found: { day: ISODate | null; at: number; end: number }[] = [];
  const add = (m: RegExpMatchArray, day: ISODate | null) =>
    found.push({ day, at: m.index!, end: m.index! + m[0].length });
  const inYear = (name: string, d: number, given: string | undefined): ISODate | null => {
    const m = MONTHS.findIndex((x) => x.startsWith(name.slice(0, 3))) + 1;
    if (given) return realDate(Number(given), m, d);
    if (/\blast\s+year\b/.test(q)) return realDate(year(today) - 1, m, d);
    if (/\bthis\s+year\b/.test(q)) return realDate(year(today), m, d);
    // Feb 29 may be some years back.
    for (let y = year(today); y > year(today) - 9; y--) {
      const day = realDate(y, m, d);
      if (day && day <= today) return day;
    }
    return null;
  };
  for (const m of q.matchAll(MONTH_FIRST)) add(m, inYear(m[1]!, Number(m[2]), m[3]));
  for (const m of q.matchAll(DAY_FIRST)) add(m, inYear(m[3]!, Number(m[1] ?? m[2]), m[4]));
  // "In June, how was the 5th?" isn't about this month.
  if (!found.length && !MONTHS.some((name) => new RegExp(`\\b${name}\\b`).test(q)))
    for (const m of q.matchAll(DAY_ONLY)) {
      const of = (back: number) => {
        const month = addMonths(monthOf(today), -back);
        return realDate(Number(month.slice(0, 4)), Number(month.slice(5, 7)), Number(m[1]));
      };
      // Without a month, the latest one that has had that day ("the 31st").
      const day =
        m[2] === 'last'
          ? of(1)
          : m[2] === 'this'
            ? of(0)
            : ([0, 1, 2].map(of).find((x) => x !== null && x <= today) ?? null);
      add(m, day);
    }
  const [one] = found;
  if (found.length !== 1 || !one!.day || one!.day > today) return null;
  if (OPEN_BEFORE.test(q.slice(0, one!.at)) || OPEN_AFTER.test(q.slice(one!.end))) return null;
  return one!.day;
}

/**
 * The period the question names, or null when it names none. Ranges end today at the latest.
 * "last week" is the whole calendar week before this one; "the last 2 weeks" counts back.
 * "my weekend" is the one just past, or on a Saturday or Sunday the current one so far.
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

  const day = namedDay(q, today);
  if (day) return { from: day, to: day };

  const thisWeek = { from: startOfWeek(today, weekStart), to: today };
  if (has(/\b(?:last|past|previous)\s+weekend\b/)) {
    // The latest Saturday–Sunday that has fully or partly passed, before this week's.
    let sat = addDays(today, -1);
    while (new Date(`${sat}T00:00:00Z`).getUTCDay() !== 6) sat = addDays(sat, -1);
    return { from: sat, to: addDays(sat, 1) > today ? today : addDays(sat, 1) };
  }
  // Not "the weekend before last".
  if (has(/\b(?:this|my|the|our)\s+weekend\b(?!\s+(?:before|after|of)\b)/)) {
    let sat = today;
    while (new Date(`${sat}T00:00:00Z`).getUTCDay() !== 6) sat = addDays(sat, -1);
    return clampToToday({ from: sat, to: addDays(sat, 1) }, today);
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

// ───────── Periods the model reads better (AI-28) ─────────

const ANY_MONTH = MONTH.replace('(', '(?:');
const NTH = '\\d{1,2}(?:st|nd|rd|th)';
const SEASON = `(?:${Object.keys(SEASONS).join('|')})`;
const A_YEAR = '(?:19|20)\\d{2}\\b';
/** "August 5, 2025", "5 August", "the 5th", "2026-08-05". */
const DATE = `(?:${ANY_MONTH}\\s+(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\b(?:,?\\s+${A_YEAR})?|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${ANY_MONTH}|${NTH}\\b|\\d{4}-\\d{2}-\\d{2})`;
/** Any one time. "May" and "March" are always months here: a range word stands before them. */
const A_TIME = `(?:${DATE}|${ANY_MONTH}|(?:mon|tues|wednes|thurs|fri|satur|sun)days?\\b|${SEASON}\\b|${A_YEAR}|today\\b|yesterday\\b|(?:this|last|past|previous)\\s+(?:weekend|week|month|year|${SEASON}|(?:mon|tues|wednes|thurs|fri|satur|sun)day|${ANY_MONTH})\\b)`;
/** The other end of a range may be only a number: "March 3 to 10". */
const OTHER_END = `(?:on\\s+)?(?:the\\s+)?(?:${A_TIME}|\\d{1,2}\\b)`;
const RANGES = [
  `\\b(?:since|until|till|before|after)\\s+(?:on\\s+)?(?:the\\s+)?${A_TIME}`,
  `\\bbetween\\s+(?:the\\s+)?${A_TIME}\\s+and\\s+${OTHER_END}`,
  `\\b${A_TIME}\\s*(?:[-–—]|\\b(?:to|through|until|till)\\b)\\s*${OTHER_END}`,
  `\\b\\d{1,2}\\s*[-–—]\\s*\\d{1,2}\\s+(?:of\\s+)?${ANY_MONTH}`,
  // Next to another month, these two are months as well.
  `\\b${ANY_MONTH}\\s+(?:and|or)\\s+(?:in\\s+)?(?:may|march)\\b`,
  // Part of a month, season or year. "Early last month" isn't one: "Did I wake up early last month?"
  `\\b(?:(?:first|second|third|fourth|last)\\s+(?:week|half)|start|beginning|middle|end)\\s+of\\s+(?:(?:the|this|last)\\s+)?(?:${ANY_MONTH}|(?:${SEASON}|month|year)\\b|${A_YEAR})`,
  `\\b(?:early|mid|late)[-\\s]+(?:${ANY_MONTH}|${SEASON}\\b)`,
].map((r) => new RegExp(r));
const DATES = new RegExp(`\\b${DATE}`, 'g');
/** A month on its own. "May" and "march" are verbs too, so only with a word that makes them months. */
const BARE_MONTH = new RegExp(
  `\\b(${MONTHS.filter((m) => m !== 'may' && m !== 'march').join('|')})\\b|\\b(?:in|during|of|since|for)\\s+(may|march)\\b|\\b(may|march)\\s+\\d{4}\\b`,
  'g',
);

/**
 * Whether the question names a range, several dates or months, or a part of a month: the model
 * reads those, and `periodFromText` would take the whole month (AI-28). The word that says so
 * must be next to a time: "since August 5", but not "Did I wake up early last week?".
 */
export function leavesPeriodToModel(question: string): boolean {
  const q = question.toLowerCase().replace(/[’']/g, '');
  if (RANGES.some((re) => re.test(q))) return true;
  const dates = q.match(DATES) ?? [];
  const months = [...q.replace(DATES, ' ').matchAll(BARE_MONTH)].map((m) => m[1] ?? m[2] ?? m[3]!);
  // "August 5" and "August" in one question are about the same time.
  const others = months.filter((m) => !dates.some((d) => d.includes(m.slice(0, 3))));
  return new Set([...dates, ...others]).size > 1;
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
