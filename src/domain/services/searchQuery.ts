/** Most tokens a query may have; more add nothing and slow the match. */
const MAX_TOKENS = 10;

/** The words of a query: runs of letters and digits, so punctuation never reaches FTS5. */
export const searchTokens = (input: string): string[] =>
  (input.normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, MAX_TOKENS);

/**
 * Turns what the user typed into a safe FTS5 MATCH expression (SRCH-3): every word quoted
 * and made a prefix (`fren` → `"fren"*`), all required. Only letters and digits survive,
 * so input can't inject FTS syntax (NEAR, OR, column filters, unbalanced quotes).
 * Returns null when there's nothing to search for.
 */
export function toFtsQuery(input: string): string | null {
  const tokens = searchTokens(input);
  return tokens.length ? tokens.map((t) => `"${t}"*`).join(' ') : null;
}

/** Delimiters `snippet()` wraps matches in; private-use characters never typed by users. */
export const MARK_START = '\u{E000}';
export const MARK_END = '\u{E001}';

/** Splits a snippet into plain and highlighted parts, for rendering `<mark>` without HTML. */
export function snippetParts(snippet: string): { text: string; match: boolean }[] {
  const parts: { text: string; match: boolean }[] = [];
  for (const piece of snippet.split(MARK_START)) {
    const [match, rest] = piece.includes(MARK_END) ? piece.split(MARK_END, 2) : [undefined, piece];
    if (match) parts.push({ text: match, match: true });
    if (rest) parts.push({ text: rest, match: false });
  }
  return parts;
}

/**
 * A piece of `body` of at most about `max` characters around the first word starting with one
 * of `tokens` (case ignored, as search matches prefixes), or from the start when none match
 * (AI-16). Cut at spaces where it can be, with "…" where text was left out.
 */
export function excerptAround(body: string, tokens: readonly string[], max = 400): string {
  const text = body.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  const lower = text.toLocaleLowerCase();
  let at = -1;
  for (const t of tokens) {
    const word = t.normalize('NFC').toLocaleLowerCase();
    if (!word) continue;
    // The token at the start of a word: "move" finds "moved", not "remove".
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u');
    const m = re.exec(lower);
    if (m && (at < 0 || m.index + m[1]!.length < at)) at = m.index + m[1]!.length;
  }
  // A third of the room before the match, so the reader sees what led up to it.
  let start = at < 0 ? 0 : Math.max(0, Math.min(at - Math.floor(max / 3), text.length - max));
  let end = Math.min(text.length, start + max);
  if (start > 0) {
    const space = text.indexOf(' ', start);
    if (space >= 0 && space < (at < 0 ? end : at)) start = space + 1;
  }
  if (end < text.length) {
    const space = text.lastIndexOf(' ', end);
    if (space > start && (at < 0 || space > at)) end = space;
  }
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}
