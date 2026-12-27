/**
 * Journal entries cut into chunks for search by meaning (V1.4.1 design §4.1, SEM-2). Pure.
 * Offsets are into `entryText(title, body)`, so a snippet can be cut again from the entry's
 * current text: chunk text itself is never stored.
 */

/** About how long a chunk may be, in characters. */
export const CHUNK_CHARS = 1000;

export interface Chunk {
  /** Order within the entry, from 0. */
  seq: number;
  /** Character offset and length in `entryText(title, body)`. */
  start: number;
  length: number;
  text: string;
}

/** The text an entry's chunks are cut from: its title, a blank line, its body. */
export const entryText = (title: string | undefined, body: string): string => `${title ?? ''}\n\n${body}`;

interface Span {
  start: number;
  end: number;
}

/** Non-blank stretches of `text` between `separator` matches, trimmed. */
function spans(text: string, from: number, to: number, separator: RegExp): Span[] {
  const out: Span[] = [];
  const re = new RegExp(separator.source, 'g');
  re.lastIndex = from;
  let at = from;
  const push = (start: number, end: number) => {
    while (start < end && /\s/.test(text[start]!)) start++;
    while (end > start && /\s/.test(text[end - 1]!)) end--;
    if (end > start) out.push({ start, end });
  };
  for (let m = re.exec(text); m && m.index < to; m = re.exec(text)) {
    push(at, Math.min(m.index + m[0].length, to));
    at = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex++;
  }
  push(at, to);
  return out;
}

/** A paragraph too long for one chunk: at sentence ends, then every CHUNK_CHARS characters. */
function pieces(text: string, p: Span): Span[] {
  if (p.end - p.start <= CHUNK_CHARS) return [p];
  return spans(text, p.start, p.end, /[.!?…]+["'”’)]*\s+/).flatMap((s) => {
    const out: Span[] = [];
    for (let i = s.start; i < s.end; i += CHUNK_CHARS) {
      let start = i;
      let end = Math.min(i + CHUNK_CHARS, s.end);
      while (start < end && /\s/.test(text[start]!)) start++;
      while (end > start && /\s/.test(text[end - 1]!)) end--;
      if (end > start) out.push({ start, end });
    }
    return out;
  });
}

/**
 * The chunks of an entry: paragraphs (split at blank lines) packed into chunks of up to
 * CHUNK_CHARS characters, in order, without overlap. An empty entry has none.
 */
export function chunkEntry(title: string | undefined, body: string): Chunk[] {
  const text = entryText(title, body);
  const parts = spans(text, 0, text.length, /\n[^\S\n]*\n\s*/).flatMap((p) => pieces(text, p));
  const chunks: Chunk[] = [];
  let current: Span | null = null;
  const close = () => {
    if (!current) return;
    chunks.push({
      seq: chunks.length,
      start: current.start,
      length: current.end - current.start,
      text: text.slice(current.start, current.end),
    });
    current = null;
  };
  for (const p of parts) {
    if (current && p.end - (current as Span).start > CHUNK_CHARS) close();
    current = current ? { start: (current as Span).start, end: p.end } : { ...p };
  }
  close();
  return chunks;
}

/** SHA-256 of a chunk's text, as hex: unchanged chunks aren't sent again (SEM-3). */
export async function contentHash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
