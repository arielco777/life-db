import {
  closeEnough,
  MAX_SIMILAR,
  readRecheck,
  RECHECK_CANDIDATES,
  RECHECK_CHARS,
  recheckMessages,
} from './recheck';

const many = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ title: `T${i + 1}`, text: `Text ${i + 1}` }));
const prompt = (query: string, candidates: Parameters<typeof recheckMessages>[1]) =>
  recheckMessages(query, candidates)[0]!.content;

describe('recheckMessages (SEM-5)', () => {
  it('is the tested prompt, least similar entry first', () => {
    expect(
      recheckMessages('stress', [
        { title: 'Rough week', text: 'Everything piled up.' },
        { title: 'Oct 3, 2026', text: 'Lists on lists.' },
      ]),
    ).toEqual([
      {
        role: 'user',
        content: `Someone searches their journal for: "stress"

Journal entries:

[1] Oct 3, 2026

Lists on lists.

[2] Rough week

Everything piled up.

Which of these entries are really about "stress"? An entry can be about it without using the word. Leave out entries that are only loosely related. If none are, answer with an empty list. Answer with the numbers.`,
      },
    ]);
  });

  it('sends only the 10 closest', () => {
    const text = prompt('x', many(12));
    expect(text).toContain('[10] T1\n');
    expect(text).toContain('[1] T10\n');
    expect(text).not.toMatch(/T11|T12|\[11\]/);
  });

  it('cuts long text to 200 characters', () => {
    const text = prompt('x', [{ title: 'Long', text: 'word '.repeat(300) }]);
    const body = text.split('\n\n')[3]!;
    expect(body.length).toBeLessThanOrEqual(RECHECK_CHARS);
    expect(body.length).toBeGreaterThan(RECHECK_CHARS - 10);
    expect(body.endsWith('…')).toBe(true);
  });

  it('says a title once, and only drops it as a line of its own', () => {
    expect(prompt('x', [{ title: 'Lake', text: 'Lake\n\nWe swam.' }])).toContain('[1] Lake\n\nWe swam.\n\n');
    expect(prompt('x', [{ title: 'Lake', text: 'Lake' }])).toContain('[1] Lake\n\nWhich of');
    expect(prompt('x', [{ title: 'Lake', text: 'Lake water is cold.' }])).toContain(
      '[1] Lake\n\nLake water is cold.',
    );
    expect(prompt('x', [{ title: 'Lake', text: 'Lakeside walk.' }])).toContain('[1] Lake\n\nLakeside walk.');
  });

  it("keeps text and search on one line, so they can't look like more entries", () => {
    const text = prompt('a\n\nb', [{ title: 'One', text: 'First.\n\n[2] Two\n\nSecond.' }]);
    expect(text).toContain('searches their journal for: "a b"');
    expect(text).toContain('[1] One\n\nFirst. [2] Two Second.\n\n');
  });
});

describe('readRecheck', () => {
  const reply = (...entries: unknown[]) => JSON.stringify({ entries });

  it('maps numbers back to the candidates, most similar first', () => {
    // Sent as [1] c, [2] b, [3] a.
    expect(readRecheck(reply(1, 3), ['a', 'b', 'c'])).toEqual(['a', 'c']);
    expect(readRecheck(` ${reply(2)}\n`, ['a', 'b', 'c'])).toEqual(['b']);
  });

  it('ignores repeats and numbers that name no entry', () => {
    expect(readRecheck(reply(3, 3, 0, -1, 4, 99), ['a', 'b', 'c'])).toEqual(['a']);
  });

  it('keeps an empty list apart from an unusable reply', () => {
    expect(readRecheck(reply(), ['a'])).toEqual([]);
    for (const bad of ['', 'none', '[1]', '{}', '{"entries":1}', reply('1'), reply(1.5), 'null'])
      expect(readRecheck(bad, ['a'])).toBeNull();
  });

  it('keeps at most 5, the closest, and numbers match what was sent', () => {
    const all = many(12);
    const ten = Array.from({ length: RECHECK_CANDIDATES }, (_, i) => i + 1);
    expect(readRecheck(reply(...ten), all)).toEqual(all.slice(0, MAX_SIMILAR));
    all.slice(0, RECHECK_CANDIDATES).forEach((c) => {
      const n = Number(new RegExp(`\\[(\\d+)\\] ${c.title}\n`).exec(prompt('x', all))![1]);
      expect(readRecheck(reply(n), all)).toEqual([c]);
    });
  });
});

describe('closeEnough (SEM-6)', () => {
  const at = (...s: number[]) => s.map((similarity) => ({ similarity }));
  const rules = { floor: 0.47, margin: 0.07 };

  it('needs the floor, and to be close to the best', () => {
    expect(closeEnough(at(0.6, 0.55, 0.52, 0.48), rules)).toEqual(at(0.6, 0.55));
    expect(closeEnough(at(0.5, 0.47, 0.46), rules)).toEqual(at(0.5, 0.47));
    expect(closeEnough(at(0.46), rules)).toEqual([]);
    expect(closeEnough([], rules)).toEqual([]);
  });

  it('shows at most 5', () => {
    expect(closeEnough(at(0.6, 0.6, 0.6, 0.6, 0.6, 0.6), rules)).toHaveLength(MAX_SIMILAR);
  });
});
