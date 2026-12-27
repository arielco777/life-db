/**
 * Numbers an answer states that none of its sources (or the question) contain: the AI's own
 * figures, which AI-12 forbids. Citation brackets don't count, "1,250" matches "1250", and a
 * date written "Aug 2, 2026" matches a source's "2026-08-02".
 * Used by tests and live model checks; a model's answer is never changed by it.
 */
export function unsupportedNumbers(answer: string, sources: readonly string[]): string[] {
  const numbers = (text: string) =>
    (text.replace(/\[\d+(?:\s*,\s*\d+)*\]/g, ' ').match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) =>
      // "Aug 2, 2026" matches "2026-08-02": leading zeros don't count.
      n
        .replace(/,(?=\d{3}\b)/g, '')
        .replace(/[.,]$/, '')
        .replace(/^0+(?=\d)/, ''),
    );
  const known = new Set(sources.flatMap(numbers));
  return [...new Set(numbers(answer))].filter((n) => !known.has(n));
}
