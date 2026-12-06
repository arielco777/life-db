import { useEffect, useId, useState } from 'react';
import { NewSecretForm } from './NewSecretForm';
import { checkMessage, formatWait, secretName } from './secret';
import { usePlatform } from '@/platform/PlatformProvider';
import type { LockCheck, LockKind, LockProof } from '@/platform/PlatformService';

/** Counts down a wait after too many wrong tries (LOCK-3). Null when there's none. */
function useWait() {
  const [until, setUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === null) return;
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n >= until) setUntil(null);
    }, 250);
    return () => clearInterval(t);
  }, [until]);
  const left = until === null ? 0 : Math.max(0, until - now);
  return {
    left,
    start(ms: number) {
      const n = Date.now();
      setNow(n);
      setUntil(ms > 0 ? n + ms : null);
    },
  };
}

/**
 * The lock screen (task 18.7, LOCK-3, LOCK-5): shown instead of the app while it is
 * locked. It shows nothing from the user's data, not even their name. A forgotten PIN or
 * password is replaced after unlocking with the recovery key.
 */
export function LockScreen({ kind, onUnlocked }: { kind: LockKind; onUnlocked(): void }) {
  const platform = usePlatform();
  const ids = useId();
  const [mode, setMode] = useState<'secret' | 'recovery' | 'new'>('secret');
  const [value, setValue] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const wait = useWait();
  const name = secretName(kind);

  const handle = (check: LockCheck, what: string) => {
    const message = checkMessage(check, what);
    setError(message);
    if (check.state !== 'ok') wait.start(check.retryAfterMs);
    return check.state === 'ok';
  };

  const submit = async (proof: LockProof) => {
    setBusy(true);
    setError(null);
    try {
      const ok = handle(await platform.unlock(proof), 'recoveryKey' in proof ? 'recovery key' : name);
      if (!ok) return;
      if ('recoveryKey' in proof) {
        setRecoveryKey(proof.recoveryKey);
        setMode('new');
      } else onUnlocked();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const waiting = wait.left > 0;
  const message = waiting ? `Too many attempts. Try again in ${formatWait(wait.left)}.` : error;

  return (
    <div className="boot lock-screen">
      <p className="lock-icon" aria-hidden>
        🔒
      </p>
      <h1>{mode === 'new' ? 'Choose a new PIN or password' : 'Life DB is locked'}</h1>
      {mode === 'new' ? (
        <>
          <p>Your recovery key unlocked Life DB. Choose what you’ll unlock it with from now on.</p>
          <NewSecretForm
            initialKind={kind}
            submitLabel="Save and open Life DB"
            busy={busy}
            error={error}
            onSubmit={(k, secret) => {
              setBusy(true);
              void platform
                .changeLock({ recoveryKey }, k, secret)
                .then((check) => {
                  if (handle(check, 'recovery key')) onUnlocked();
                })
                .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
                .finally(() => setBusy(false));
            }}
          />
        </>
      ) : (
        <form
          className="stack-sm lock-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!value || waiting) return;
            void submit(mode === 'secret' ? { secret: value } : { recoveryKey: value });
          }}
        >
          <label htmlFor={`${ids}-v`}>
            {mode === 'secret' ? (kind === 'pin' ? 'PIN' : 'Password') : 'Recovery key'}
          </label>
          <input
            key={mode}
            id={`${ids}-v`}
            type={mode === 'secret' ? 'password' : 'text'}
            inputMode={mode === 'secret' && kind === 'pin' ? 'numeric' : undefined}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize={mode === 'recovery' ? 'characters' : undefined}
            placeholder={mode === 'recovery' ? 'XXXX-XXXX-XXXX-XXXX-XXXX-XXXX' : undefined}
            autoFocus
            value={value}
            disabled={waiting}
            aria-invalid={!!error}
            aria-describedby={message ? `${ids}-m` : undefined}
            onChange={(e) => setValue(e.target.value)}
          />
          {message && (
            <p id={`${ids}-m`} className="error" role="alert">
              {message}
            </p>
          )}
          <div className="row">
            <button type="submit" disabled={busy || waiting || !value}>
              {busy ? 'Unlocking…' : 'Unlock'}
            </button>
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setMode(mode === 'secret' ? 'recovery' : 'secret');
                setValue('');
                setError(null);
              }}
            >
              {mode === 'secret' ? `Forgot your ${name}?` : `Use your ${name} instead`}
            </button>
          </div>
          {mode === 'recovery' && (
            <p className="small muted">
              The recovery key was shown when the lock was turned on. You’ll choose a new {name} next.
            </p>
          )}
        </form>
      )}
    </div>
  );
}
