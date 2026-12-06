import { useId, useState, type ReactNode } from 'react';
import { MIN_PASSWORD_CHARS, MIN_PIN_DIGITS, secretName, secretProblem } from './secret';
import type { LockKind } from '@/platform/PlatformService';
import { Field } from '@/ui/Field';

/**
 * Choosing a PIN or password, entered twice (LOCK-1). Used to turn the lock on, to
 * change it, and after unlocking with the recovery key (LOCK-5). `extra` goes above the
 * buttons (e.g. a field for the current PIN).
 */
export function NewSecretForm({
  initialKind = 'pin',
  submitLabel,
  busy,
  error,
  extra,
  onSubmit,
  onCancel,
}: {
  initialKind?: LockKind;
  submitLabel: string;
  busy?: boolean;
  error?: string | null;
  extra?: ReactNode;
  onSubmit(kind: LockKind, secret: string): void;
  onCancel?: () => void;
}) {
  const ids = useId();
  const [kind, setKind] = useState<LockKind>(initialKind);
  const [secret, setSecret] = useState('');
  const [repeat, setRepeat] = useState('');
  const [tried, setTried] = useState(false);
  const problem = secretProblem(kind, secret);
  const mismatch = !problem && secret !== repeat;
  const name = secretName(kind);
  const label = name[0]!.toUpperCase() + name.slice(1);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (!problem && !mismatch) onSubmit(kind, secret);
      }}
    >
      <div className="dialog-body stack-sm">
        <fieldset className="field">
          <legend>Unlock with</legend>
          <div className="segmented">
            {(['pin', 'password'] as const).map((k) => (
              <label key={k} className={kind === k ? 'on' : undefined}>
                <input
                  type="radio"
                  name={`${ids}-kind`}
                  checked={kind === k}
                  onChange={() => {
                    setKind(k);
                    setSecret('');
                    setRepeat('');
                    setTried(false);
                  }}
                />
                {k === 'pin' ? 'PIN' : 'Password'}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="small muted">
          {kind === 'pin'
            ? `At least ${MIN_PIN_DIGITS} digits. A PIN is quick to type but easier to guess for someone with a copy of your files.`
            : `At least ${MIN_PASSWORD_CHARS} characters. A long password protects much better than a PIN.`}
        </p>
        <Field label={`New ${name}`} id={`${ids}-s`} error={tried && problem ? problem : undefined}>
          <input
            id={`${ids}-s`}
            type="password"
            inputMode={kind === 'pin' ? 'numeric' : undefined}
            autoComplete="new-password"
            value={secret}
            aria-invalid={tried && !!problem}
            onChange={(e) => setSecret(e.target.value)}
          />
        </Field>
        <Field
          label={`Repeat the ${name}`}
          id={`${ids}-r`}
          error={tried && mismatch ? `The ${name}s don’t match.` : undefined}
        >
          <input
            id={`${ids}-r`}
            type="password"
            inputMode={kind === 'pin' ? 'numeric' : undefined}
            autoComplete="new-password"
            value={repeat}
            aria-invalid={tried && mismatch}
            onChange={(e) => setRepeat(e.target.value)}
          />
        </Field>
        {extra}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="dialog-actions">
        {onCancel && (
          <button type="button" className="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        )}
        <button type="submit" disabled={busy}>
          {submitLabel.replace('{Secret}', label)}
        </button>
      </div>
    </form>
  );
}
