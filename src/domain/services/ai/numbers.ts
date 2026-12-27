/**
 * Numbers an answer states that none of its sources (or the question) contain: the AI's own
 * figures, which AI-12 forbids. Citation brackets don't count, and "1,250" matches "1250".
 * Used by tests and live model checks; a model's answer is never changed by it.
 */
export function unsupportedNumbers(answer: string, sources: readonly string[]): string[] {
  const numbers = (text: string) =>
    (text.replace(/\[\d+(?:\s*,\s*\d+)*\]/g, ' ').match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) =>
      n.replace(/,(?=\d{3}\b)/g, '').replace(/[.,]$/, ''),
    );
  const known = new Set(sources.flatMap(numbers));
  return [...new Set(numbers(answer))].filter((n) => !known.has(n));
}
