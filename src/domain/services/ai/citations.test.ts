import { citedText, parseCitations } from './citations';

describe('citations (task 72.5, AI-12)', () => {
  it('splits text and valid citations, including lists', () => {
    expect(parseCitations('You slept less [1]. It began with the new job [2, 3].', 3)).toEqual([
      { text: 'You slept less ' },
      { cite: [1] },
      { text: '. It began with the new job ' },
      { cite: [2, 3] },
      { text: '.' },
    ]);
    expect(parseCitations('No citations here.', 3)).toEqual([{ text: 'No citations here.' }]);
    expect(parseCitations('', 3)).toEqual([]);
  });

  it('keeps the space before a citation only when it was written', () => {
    expect(parseCitations('Sleep [1] and run[2].', 2)).toEqual([
      { text: 'Sleep ' },
      { cite: [1] },
      { text: ' and run' },
      { cite: [2] },
      { text: '.' },
    ]);
  });

  it('removes citations of sources that weren’t given, with the space before them', () => {
    expect(citedText(parseCitations('You ran more [4]. Mood rose [1, 7] too [0].', 3))).toBe(
      'You ran more. Mood rose [1] too.',
    );
  });

  it('spells out ranges, in order and without repeats', () => {
    expect(parseCitations('All [3-1, 2] of them.', 5)).toEqual([
      { text: 'All ' },
      { cite: [1, 2, 3] },
      { text: ' of them.' },
    ]);
    expect(citedText(parseCitations('See [2–4]', 3))).toBe('See [2, 3]');
  });

  it('leaves other brackets alone', () => {
    expect(citedText(parseCitations('A list [a, b] and [] and [1 ', 3))).toBe('A list [a, b] and [] and [1 ');
  });

  it('holds back a bracket still being written while streaming', () => {
    expect(citedText(parseCitations('You slept less [', 2, { streaming: true }))).toBe('You slept less');
    expect(citedText(parseCitations('You slept less [1, ', 2, { streaming: true }))).toBe('You slept less');
    expect(citedText(parseCitations('You slept less [1]', 2, { streaming: true }))).toBe(
      'You slept less [1]',
    );
    // When the answer is finished, an unclosed bracket is just text.
    expect(citedText(parseCitations('You slept less [1', 2))).toBe('You slept less [1');
  });
});

describe('wordy citations (live test findings)', () => {
  it.each([
    ['You slept less (source 1).', 'You slept less [1].'],
    ['You slept less, in source [1].', 'You slept less, [1].'],
    ['Mood rose [source 2].', 'Mood rose [2].'],
    ['See sources 1 and 2.', 'See [1, 2].'],
    ['Per source 3, you ran.', 'Per [3], you ran.'],
    ['Open source software is fine.', 'Open source software is fine.'],
  ])('%s', (text, out) => expect(citedText(parseCitations(text, 3))).toBe(out));
});
