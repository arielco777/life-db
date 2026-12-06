// @vitest-environment jsdom
import {
  isISODate,
  logicalDateOf,
  logicalToday,
  msUntilNextDayStart,
  subscribeToDayChange,
  toISODate,
} from './clock';

const at = (iso: string) => new Date(iso); // local time (no Z)

describe('logical date (SET-4)', () => {
  it('counts hours before the day start as the previous day', () => {
    expect(logicalDateOf(at('2026-08-15T01:30:00'), 4)).toBe('2026-08-14');
    expect(logicalDateOf(at('2026-08-15T03:59:59'), 4)).toBe('2026-08-14');
    expect(logicalDateOf(at('2026-08-15T04:00:00'), 4)).toBe('2026-08-15');
  });

  it('midnight start means the calendar date', () => {
    expect(logicalDateOf(at('2026-08-15T00:10:00'), 0)).toBe('2026-08-15');
  });

  it('rolls back across month and year boundaries', () => {
    expect(logicalDateOf(at('2026-03-01T02:00:00'), 4)).toBe('2026-02-28');
    expect(logicalDateOf(at('2028-03-01T02:00:00'), 4)).toBe('2028-02-29'); // leap year
    expect(logicalDateOf(at('2027-01-01T03:00:00'), 4)).toBe('2026-12-31');
  });

  it('logicalToday reads the injected clock', () => {
    expect(logicalToday(4, { now: () => at('2026-08-15T02:00:00') })).toBe('2026-08-14');
  });
});

describe('date helpers', () => {
  it('formats local dates', () => {
    expect(toISODate(at('2026-01-05T23:59:00'))).toBe('2026-01-05');
  });

  it('validates real calendar dates only', () => {
    expect(isISODate('2026-08-14')).toBe(true);
    expect(isISODate('2028-02-29')).toBe(true);
    expect(isISODate('2026-02-29')).toBe(false);
    expect(isISODate('2026-13-01')).toBe(false);
    expect(isISODate('2026-8-14')).toBe(false);
    expect(isISODate('2026-08-14T00:00')).toBe(false);
  });
});

describe('when the next day starts (task 20.4)', () => {
  afterEach(() => vi.useRealTimers());

  it('counts to the next day-start hour, today or tomorrow', () => {
    expect(msUntilNextDayStart(4, new Date(2026, 11, 12, 3, 59))).toBe(60_000);
    expect(msUntilNextDayStart(4, new Date(2026, 11, 12, 4, 0))).toBe(24 * 3_600_000);
    expect(msUntilNextDayStart(0, new Date(2026, 11, 12, 23, 30))).toBe(30 * 60_000);
  });

  it('notifies at the boundary, every day, and when the window comes back', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(new Date(2026, 11, 12, 3, 0));
    const onChange = vi.fn();
    const stop = subscribeToDayChange(4, onChange);
    expect(logicalToday(4)).toBe('2026-12-11');
    vi.advanceTimersByTime(60 * 60_000 + 1000);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(logicalToday(4)).toBe('2026-12-12');
    vi.advanceTimersByTime(24 * 3_600_000);
    expect(onChange).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new Event('focus'));
    expect(onChange).toHaveBeenCalledTimes(3);
    stop();
    vi.advanceTimersByTime(48 * 3_600_000);
    window.dispatchEvent(new Event('focus'));
    expect(onChange).toHaveBeenCalledTimes(3);
  });
});
