import { topicWords } from './topicWords';

describe('topicWords', () => {
  it.each([
    ['being proud of myself', ['proud']],
    ['not being able to sleep', ['sleep']],
    ['Feeling overwhelmed', ['overwhelmed']],
    ['the move', ['move']],
    // Nothing else is left: keep them.
    ['my feelings', ['feelings']],
    ['how I felt', ['how', 'I', 'felt']],
  ])('%s', (text, kept) => expect(topicWords(text.split(' '))).toEqual(kept));
});
