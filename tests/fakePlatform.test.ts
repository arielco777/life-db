import { fakePlatform } from './fakePlatform';

/** The search tests rely on what the fake search model calls similar (76.2). */
describe('the fake search model', () => {
  const similarity = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x * b[i]!, 0);

  it('makes set texts similar, and any other text similar only to itself', async () => {
    const platform = fakePlatform();
    platform.aiVectors.set('too much to do', [1, 0]).set('overwhelmed', [0.8, 0.6]);
    const { signal } = new AbortController();
    const inputs = ['doc: too much to do today', 'query: overwhelmed', 'soup', 'a run', 'soup'];
    const [entry, query, soup, run, again] = (await platform.ai.embed('e', inputs, signal)) as number[][];
    expect(similarity(entry!, query!)).toBeCloseTo(0.8);
    expect(similarity(soup!, query!)).toBe(0);
    expect(similarity(soup!, run!)).toBe(0);
    expect(similarity(soup!, again!)).toBe(1);
    expect(platform.aiEmbeds).toEqual([{ model: 'e', inputs }]);
  });
});
