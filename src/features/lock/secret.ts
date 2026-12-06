import type { LockCheck, LockKind } from '@/platform/PlatformService';

/** LOCK-1, matching the Rust rules (src-tauri/core/src/lock.rs). */
export const MIN_PIN_DIGITS = 6;
export const MIN_PASSWORD_CHARS = 8;

/** One repeated digit (`000000`) or a straight run up or down (`123456`, `987654`). */
function isTrivialPin(pin: string): boolean {
  const d = [...pin].map(Number);
  const step = (s: number) => d.every((x, i) => i === 0 || x - d[i - 1]! === s);
  return step(0) || step(1) || step(-1);
}

/** Why `secret` can't be used, or null if it can. */
export function secretProblem(kind: LockKind, secret: string): string | null {
  if (kind === 'pin') {
    if (!new RegExp(`^[0-9]{${MIN_PIN_DIGITS},}$`).test(secret)) return 'A PIN must be at least 6 digits.';
    if (isTrivialPin(secret)) return 'That PIN is too easy to guess. Avoid repeated digits and sequences.';
    return null;
  }
  return [...secret].length < MIN_PASSWORD_CHARS ? 'A password must be at least 8 characters.' : null;
}

export const secretName = (kind: LockKind) => (kind === 'pin' ? 'PIN' : 'password');

/** 30000 → "0:30". */
export function formatWait(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The message for a proof that wasn't accepted, or null for `ok`. */
export function checkMessage(check: LockCheck, what: string): string | null {
  if (check.state === 'ok') return null;
  if (check.state === 'wait' || check.retryAfterMs > 0)
    return `Too many attempts. Try again in ${formatWait(check.retryAfterMs)}.`;
  return `That ${what} isn’t right.`;
}
