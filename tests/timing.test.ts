import { expectQuick, median } from './timing';

/** NFR-58: the perf tests' shared way to judge a timed step. */
describe('expectQuick (NFR-58)', () => {
  const runs = (...times: number[]) => {
    const run = vi.fn(async (i: number) => times[i]!);
    return run;
  };
  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('takes the median of three runs, so one slow run passes', async () => {
    const run = runs(40, 300, 45);
    await expect(expectQuick('step', 100, run)).resolves.toBe(45);
    expect(run).toHaveBeenCalledTimes(3);
    expect(console.info).toHaveBeenCalledWith('step: 45 ms (median of 40, 300, 45)');
  });

  it('measures three more times when the median misses, and passes if that one is within', async () => {
    const run = runs(120, 130, 40, 50, 60, 200);
    await expect(expectQuick('step', 100, run)).resolves.toBe(60);
    expect(run.mock.calls.map(([i]) => i)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(console.info).toHaveBeenCalledWith(
      'step: 120 ms (median of 120, 130, 40); over 100 ms, so measured again: 60 ms (median of 50, 60, 200)',
    );
  });

  it('fails when both medians miss, and never raises the limit', async () => {
    await expect(expectQuick('step', 100, runs(120, 130, 140, 100, 150, 90))).rejects.toThrow(
      /step \(limit 100 ms\)/,
    );
  });

  it('median of an odd count is the middle value', () => {
    expect(median([3, 1, 2])).toBe(2);
  });
});
