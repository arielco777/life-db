/** A piece of an answer: plain text, or a citation of one or more sources (AI-12). */
export type AnswerPart = { text: string } | { cite: number[] };

/** Numbers in one citation; ranges like [2-4] are spelled out up to this many. */
const MAX_PER_CITATION = 10;

/** `[1]`, `[1, 3]`, `[2-4]`, `[1,2–3]`: brackets of numbers, commas and ranges. */
const CITATION = /\s*\[(\s*\d+(?:\s*[-–]\s*\d+)?(?:\s*,\s*\d+(?:\s*[-–]\s*\d+)?)*\s*)\]/g;
/**
 * Small models cite in their own ways: "source 1", "(source 1)", "[source 1]", "in source [1]",
 * "sources 1 and 2". These become plain "[1]", "[1, 2]".
 */
const WORDY =
  /\s*(?:\(|\[)?\s*(?:\b(?:in|from)\s+)?\bsources?\s*\[?\s*(\d+(?:\s*(?:,|and|&)\s*\d+)*)\s*\]?\s*(?:\)|\])?/gi;
const tidy = (text: string) =>
  text.replace(WORDY, (_, list: string) => ` [${list.split(/\s*(?:,|and|&)\s*/i).join(', ')}]`);

/** A bracket still being written at the end of a streamed answer. */
const PARTIAL = /\s*\[[\d\s,\-–]*$/;

function numbers(inner: string): number[] {
  const out: number[] = [];
  for (const piece of inner.split(',')) {
    const [a, b] = piece.split(/[-–]/).map((s) => Number(s.trim()));
    const [from, to] = b === undefined ? [a!, a!] : [Math.min(a!, b), Math.max(a!, b)];
    for (let n = from; n <= to && out.length < MAX_PER_CITATION; n++) if (!out.includes(n)) out.push(n);
  }
  return out;
}

/**
 * Splits an answer into text and citations (design §4.6). Citations of sources that weren't
 * given are removed, along with the space before them; a bracket with none left is removed
 * whole. While `streaming`, a bracket still being written at the end is held back.
 */
export function parseCitations(text: string, sourceCount: number, { streaming = false } = {}): AnswerPart[] {
  const body = tidy(streaming ? text.replace(PARTIAL, '') : text);
  const parts: AnswerPart[] = [];
  const pushText = (t: string) => {
    if (!t) return;
    const last = parts.at(-1);
    if (last && 'text' in last) last.text += t;
    else parts.push({ text: t });
  };
  let at = 0;
  for (const m of body.matchAll(CITATION)) {
    pushText(body.slice(at, m.index));
    at = m.index + m[0].length;
    const valid = numbers(m[1]!).filter((n) => n >= 1 && n <= sourceCount);
    if (!valid.length) continue;
    // Keep the space before a citation only if it was there ("sleep [1]" vs "sleep[1]").
    if (/^\s/.test(m[0])) pushText(' ');
    parts.push({ cite: valid });
  }
  pushText(body.slice(at));
  return parts;
}

/** The answer as text, with only valid citations, written `[1, 3]` (for saving). */
export function citedText(parts: readonly AnswerPart[]): string {
  return parts.map((p) => ('text' in p ? p.text : `[${p.cite.join(', ')}]`)).join('');
}
