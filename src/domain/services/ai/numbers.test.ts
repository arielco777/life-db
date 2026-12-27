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
  });

  it('the answer prompt’s own example carries no numbers to copy (live test: 7.1 h leaked)', () => {
    const system = answerMessages([], [], [], 'Sleep?')[0]!.content;
    const example = system.match(/like this: “([^”]*)”/)![1]!;
    expect(example.replace(/\[\d+\]/g, '')).not.toMatch(/\d/);
  });
});
