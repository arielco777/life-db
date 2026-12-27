import { CHUNK_CHARS, chunkEntry, contentHash, entryText } from './chunks';

// V1.4.1 design §4.1, SEM-2.

/** Every chunk's text is exactly its slice of the entry's text. */
function expectSlices(title: string | undefined, body: string) {
  const text = entryText(title, body);
  const chunks = chunkEntry(title, body);
  chunks.forEach((c, i) => {
    expect(c.seq).toBe(i);
    expect(c.text).toBe(text.slice(c.start, c.start + c.length));
    expect(c.length).toBeLessThanOrEqual(CHUNK_CHARS);
    expect(c.text).toBe(c.text.trim());
  });
  // In order, without overlap.
  for (let i = 1; i < chunks.length; i++)
    expect(chunks[i]!.start).toBeGreaterThanOrEqual(chunks[i - 1]!.start + chunks[i - 1]!.length);
  return chunks;
}

const sentence = (n: number) => `Sentence number ${n} is about the garden and the weather today.`;

describe('chunkEntry', () => {
  it('keeps a short entry, title and body, in one chunk', () => {
    const chunks = expectSlices('Beach', 'Swam in the sea.\n\nThen read a book.');
    expect(chunks.map((c) => c.text)).toEqual(['Beach\n\nSwam in the sea.\n\nThen read a book.']);
    expect(chunks[0]!.start).toBe(0);
  });

  it('has no chunks for an empty entry, and one for a title alone or a body alone', () => {
    expect(chunkEntry(undefined, '')).toEqual([]);
    expect(chunkEntry('', '  \n\n  ')).toEqual([]);
    expect(expectSlices('Only a title', '').map((c) => c.text)).toEqual(['Only a title']);
    const untitled = expectSlices(undefined, 'Only a body.');
    expect(untitled).toEqual([{ seq: 0, start: 2, length: 12, text: 'Only a body.' }]);
  });

  it('packs paragraphs into chunks of up to about 1,000 characters', () => {
    const paragraph = (n: number) => [sentence(n), sentence(n + 1), sentence(n + 2)].join(' ');
    const body = Array.from({ length: 12 }, (_, i) => paragraph(i * 3)).join('\n\n');
    const chunks = expectSlices('Garden', body);
    expect(chunks.length).toBeGreaterThan(2);
    // A chunk ends at the end of a paragraph, never inside one.
    for (const c of chunks) expect(c.text.endsWith('today.')).toBe(true);
    expect(chunks.map((c) => c.text).join('\n\n')).toBe(entryText('Garden', body));
  });

  it('splits a long paragraph at sentence ends, and a long sentence every 1,000 characters', () => {
    const long = Array.from({ length: 40 }, (_, i) => sentence(i)).join(' ');
    const chunks = expectSlices(undefined, long);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) expect(c.text).toMatch(/^Sentence number \d+ .* today\.$/s);

    // 2,499 characters and no sentence end: cut every 1,000, without the spaces at the cuts.
    const words = 'word '.repeat(500).trim();
    expect(expectSlices(undefined, words).map((c) => c.length)).toEqual([999, 999, 499]);
  });

  it('treats blank lines with spaces as paragraph breaks, and single newlines as text', () => {
    const chunks = expectSlices(undefined, 'Line one\nline two\n   \nNext paragraph');
    expect(chunks.map((c) => c.text)).toEqual(['Line one\nline two\n   \nNext paragraph']);
  });
});

describe('contentHash', () => {
  it('is the SHA-256 of the text, the same for the same text', async () => {
    expect(await contentHash('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await contentHash('Café')).toBe(await contentHash('Café'));
    expect(await contentHash('a')).not.toBe(await contentHash('b'));
  });
});
