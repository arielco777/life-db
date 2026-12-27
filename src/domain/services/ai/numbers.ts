/**
 * Numbers an answer states that none of its sources (or the question) contain: the AI's own
 * figures, which AI-12 forbids. Citation brackets don't count, "1,250" matches "1250", and
 * leading zeros don't count. Dates are checked as whole days: "Aug 6–8" needs Aug 6 and Aug 8
 * in the sources (written "Aug 6, 2026" or "2026-08-06"), not just a 6 and an 8 somewhere.
 * Used by the answer's note, tests and live model checks; an answer is never changed by it.
 */
export function unsupportedNumbers(answer: string, sources: readonly string[]): string[] {
  const known = sources.map(read);
  const knownNumbers = new Set(known.flatMap((k) => k.numbers));
  const knownDays = new Set(known.flatMap((k) => k.days));
  const said = read(answer);
  return [
    ...new Set([
      ...said.days.filter((d) => !knownDays.has(d)).map(dayText),
      ...said.numbers.filter((n) => !knownNumbers.has(n)),
    ]),
  ];
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** "Aug 6", "August 6th", "Aug 6–8", "Sept 6 - 8": the month, the first day and the last. */
const NAMED_DATE =
  /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:\s*[–—-]\s*(\d{1,2})(?:st|nd|rd|th)?\b(?![:.,]\d))?/g;
const ISO_DATE = /\b(\d{4})-(\d{2})-(\d{2})\b/g;

const number = (n: string) =>
  n
    .replace(/,(?=\d{3}\b)/g, '')
    .replace(/[.,]$/, '')
    .replace(/^0+(?=\d)/, '');

/** A day of the year as "month-day"; a written year is checked as a number. */
const day = (month: number, d: number) => `${month}-${d}`;
const dayText = (key: string) => {
  const [m, d] = key.split('-').map(Number);
  const name = MONTHS[m! - 1]!;
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${d}`;
};

/** The days and the other numbers a text states. */
function read(text: string): { days: string[]; numbers: string[] } {
  const days: string[] = [];
  const rest = text
    .replace(/\[\d+(?:\s*,\s*\d+)*\]/g, ' ')
    .replace(ISO_DATE, (_, y: string, m: string, d: string) => {
      days.push(day(Number(m), Number(d)));
      return ` ${y} `;
    })
    .replace(NAMED_DATE, (_, name: string, first: string, last?: string) => {
      const m = MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
      days.push(day(m, Number(first)));
      if (last) days.push(day(m, Number(last)));
      return ' ';
    });
  return { days, numbers: (rest.match(/\d+(?:[.,]\d+)*/g) ?? []).map(number) };
}
