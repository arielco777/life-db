import { answerMessages } from './prompt';
import { unsupportedNumbers } from './numbers';

describe('numbers the sources don’t contain (AI-12)', () => {
  const sources = [
    'Sleep: 7.5 h a night over the last 30 days, 7.2 h the 30 days before.',
    'Spending: $1,250.40 in July.',
  ];

  it('lists invented figures, ignoring citations', () => {
    expect(unsupportedNumbers('You slept 7.5 h [1], down from 7.1 h [1, 2].', sources)).toEqual(['7.1']);
    expect(unsupportedNumbers('You spent $1250.40 in July [2].', sources)).toEqual([]);
    expect(unsupportedNumbers('In the last 30 days you slept 7.5 h.', sources)).toEqual([]);
    // Journal excerpts carry ISO dates; answers write them out.
    expect(
      unsupportedNumbers('You wrote about it on Aug 2, 2026 [1].', ['[1] Journal, 2026-08-02: We moved.']),
    ).toEqual([]);
    expect(
      unsupportedNumbers('You wrote about it on Aug 3, 2026 [1].', ['[1] Journal, 2026-08-02: We moved.']),
    ).toEqual(['Aug 3']);
  });

  it('checks dates as whole days (five-model run: “Aug 6–8” passed on a stray 6 h)', () => {
    const src = [
      'Sleep: averaged 6 h from Aug 8, 2026 to Aug 9, 2026 (2 logged days).',
      '[2] Journal, 2026-08-02: Moved.',
    ];
    expect(unsupportedNumbers('Last weekend, Aug 8–9, you slept 6 h [1].', src)).toEqual([]);
    expect(unsupportedNumbers('On August 2nd, 2026 you moved [2].', src)).toEqual([]);
    expect(unsupportedNumbers('From Aug 6–8 you slept 6 h [1].', src)).toEqual(['Aug 6']);
    expect(unsupportedNumbers('You slept 8 h on Aug 9 [1].', src)).toEqual(['8']);
    // The month name "May" only counts before a day.
    expect(unsupportedNumbers('You may want 6 h [1].', src)).toEqual([]);
  });

  it('the answer prompt’s own example carries no numbers to copy (live test: 7.1 h leaked)', () => {
    const system = answerMessages([], [], [], 'Sleep?')[0]!.content;
    const example = system.match(/like this: “([^”]*)”/)![1]!;
    expect(example.replace(/\[\d+\]/g, '')).not.toMatch(/\d/);
  });
});
