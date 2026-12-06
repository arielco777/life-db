import { checkMessage, formatWait, secretProblem } from './secret';

describe('lock secret rules (LOCK-1)', () => {
  it('accepts 6+ digit PINs that aren’t trivial, and 8+ character passwords', () => {
    expect(secretProblem('pin', '482913')).toBeNull();
    expect(secretProblem('pin', '12345')).toMatch(/at least 6 digits/);
    expect(secretProblem('pin', '12a456')).toMatch(/at least 6 digits/);
    for (const pin of ['123456', '987654', '000000']) expect(secretProblem('pin', pin)).toMatch(/too easy/);
    expect(secretProblem('password', 'eight ch')).toBeNull();
    expect(secretProblem('password', 'seven c')).toMatch(/at least 8/);
  });

  it('words wrong answers and waits', () => {
    expect(formatWait(30_000)).toBe('0:30');
    expect(formatWait(299_001)).toBe('5:00');
    expect(checkMessage({ state: 'ok' }, 'PIN')).toBeNull();
    expect(checkMessage({ state: 'wrong', retryAfterMs: 0 }, 'PIN')).toBe('That PIN isn’t right.');
    expect(checkMessage({ state: 'wrong', retryAfterMs: 30_000 }, 'PIN')).toBe(
      'Too many attempts. Try again in 0:30.',
    );
    expect(checkMessage({ state: 'wait', retryAfterMs: 61_000 }, 'PIN')).toBe(
      'Too many attempts. Try again in 1:01.',
    );
  });
});
