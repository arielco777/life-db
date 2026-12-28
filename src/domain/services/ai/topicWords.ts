/**
 * Words too common to look for in the journal, and the ones questions about it are made of
 * ("When did I write about feeling…"). English only, like the app.
 */
const COMMON = new Set(
  (
    'a an the and or but of to in on at for with about from by as is am are was were be been being ' +
    'do did does have has had i me my mine myself we us our you your it its this that these those ' +
    'not no able can could would will just when what how where who why ' +
    'feel feeling feels felt write wrote written writing time times'
  ).split(' '),
);

/** The words worth searching for: without the common ones, unless nothing else is left. */
export function topicWords(words: readonly string[]): string[] {
  const kept = words.filter((w) => !COMMON.has(w.toLowerCase()));
  return kept.length ? kept : [...words];
}
