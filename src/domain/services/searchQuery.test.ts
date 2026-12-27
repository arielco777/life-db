import { excerptAround, MARK_END, MARK_START, snippetParts, toFtsQuery } from './searchQuery';

describe('toFtsQuery (SRCH-3)', () => {
  it('quotes each word as a required prefix', () => {
    expect(toFtsQuery('fren')).toBe('"fren"*');
    expect(toFtsQuery('  Learn   French ')).toBe('"Learn"* "French"*');
    expect(toFtsQuery('café 2026')).toBe('"café"* "2026"*');
  });

  it('drops FTS syntax and punctuation, so input can never inject operators', () => {
    expect(toFtsQuery('"a" OR b*')).toBe('"a"* "OR"* "b"*');
    expect(toFtsQuery('title:secret NEAR(x y)')).toBe('"title"* "secret"* "NEAR"* "x"* "y"*');
    expect(toFtsQuery("don't-stop")).toBe('"don"* "t"* "stop"*');
    expect(toFtsQuery('" * ( ) : ^ -')).toBeNull();
    expect(toFtsQuery('')).toBeNull();
  });

  it('caps the number of words', () => {
    expect(toFtsQuery('a b c d e f g h i j k l')!.split(' ')).toHaveLength(10);
  });
});

describe('snippetParts', () => {
  it('splits highlighted matches from plain text', () => {
    expect(
      snippetParts(`…went to ${MARK_START}French${MARK_END} class, ${MARK_START}fren${MARK_END}`),
    ).toEqual([
      { text: '…went to ', match: false },
      { text: 'French', match: true },
      { text: ' class, ', match: false },
      { text: 'fren', match: true },
    ]);
    expect(snippetParts('<b>plain</b>')).toEqual([{ text: '<b>plain</b>', match: false }]);
  });
});

describe('excerptAround (AI-16)', () => {
  const words = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `w${from + i}`).join(' ');

  it('keeps short text whole, with spaces tidied', () => {
    expect(excerptAround('  Moved the boxes\n\ntoday. ', ['box'], 400)).toBe('Moved the boxes today.');
  });

  it('cuts from the start, at a space, when nothing matches', () => {
    const body = words(200);
    const cut = excerptAround(body, ['nothing'], 100);
    expect(cut.startsWith('w0 w1')).toBe(true);
    expect(cut.endsWith('…')).toBe(true);
    expect(cut.length).toBeLessThanOrEqual(101);
    expect(
      cut
        .slice(0, -1)
        .split(' ')
        .every((w) => /^w\d+$/.test(w)),
    ).toBe(true);
  });

  it('centres on the first word starting with a token, case ignored', () => {
    const body = `${words(100)} We Moved to the coast. ${words(100, 100)} moving again`;
    const cut = excerptAround(body, ['remove', 'move'], 120);
    expect(cut).toMatch(/^…/);
    expect(cut).toMatch(/…$/);
    expect(cut).toContain('We Moved to the coast.');
    expect(cut).not.toContain('moving again');
    expect(cut.length).toBeLessThanOrEqual(122);
  });

  it('matches at the start of words only, and handles a match near the end', () => {
    const body = `${words(100)} the remover came. ${words(5, 500)} move`;
    const cut = excerptAround(body, ['move'], 80);
    expect(cut.endsWith('move')).toBe(true);
    expect(cut).toMatch(/^…/);
    expect(excerptAround(`${words(100)} a+b (c)`, ['(c', 'a+b'], 50)).toContain('a+b');
  });
});
