/**
 * NFR-58: one way to judge a timed step in the perf tests. The step runs three times and the
 * median is compared with its limit, so one pause (garbage collection, a busy CI runner)
 * doesn't fail it. A median over the limit gets one more try of three runs, and only a
 * second miss fails. Limits are never raised here. Both medians are printed.
 *
 * `run(i)` does one run (i counts from 0, and goes on counting in the retry) and returns
 * the milliseconds it measured. Put any undoing or moving on that the step needs before
 * the timer starts inside `run`, so each run measures the same thing.
 */
export async function expectQuick(
  label: string,
  limit: number,
  run: (i: number) => Promise<number>,
): Promise<number> {
  const round = async (from: number) => {
    const times: number[] = [];
    for (let i = from; i < from + 3; i++) times.push(await run(i));
    return times;
  };
  const first = await round(0);
  let ms = median(first);
  let line = `${label}: ${describe(first)}`;
  if (ms >= limit) {
    const second = await round(3);
    ms = median(second);
    line += `; over ${limit} ms, so measured again: ${describe(second)}`;
  }
  console.info(line);
  expect(ms, `${label} (limit ${limit} ms)`).toBeLessThan(limit);
  return ms;
}

/** Milliseconds `fn` takes. */
export async function timeOf(fn: () => unknown): Promise<number> {
  const t0 = performance.now();
  await fn();
  return performance.now() - t0;
}

export function median(times: number[]): number {
  const sorted = [...times].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

const describe = (times: number[]) =>
  `${median(times).toFixed(0)} ms (median of ${times.map((t) => t.toFixed(0)).join(', ')})`;
