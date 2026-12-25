import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, useSyncExternalStore, type ReactNode } from 'react';
import { NewSecretForm } from './NewSecretForm';
import { flushBeforeClose } from '@/app/closeGuard';
import { DomainError } from '@/domain/errors';
import { checkMessage, secretName } from './secret';
import { useToday } from '@/features/settings/hooks';
import { usePlatform } from '@/platform/PlatformProvider';
import type { LockCheck, LockKind, PlatformService } from '@/platform/PlatformService';
import { Modal } from '@/ui/Modal';
import { useToast } from '@/ui/Toast';

export const lockKeys = { info: ['platform', 'lock-info'] as const };

/** Whether the app lock is on (null while loading). */
export function useLockKind(): LockKind | null | undefined {
  const platform = usePlatform();
  return useQuery({ queryKey: lockKeys.info, queryFn: () => platform.lockInfo() }).data?.kind;
}

export const LOCK_NOT_SAVED =
  "Some changes couldn't be saved, so the app didn't lock. Check the journal entry, then lock again.";

// Whether Lock now is waiting for saves; a second press meanwhile is ignored (SAVE-1).
let locking = false;
const lockingListeners = new Set<() => void>();
function setLocking(value: boolean) {
  locking = value;
  for (const l of lockingListeners) l();
}

/** True while Lock now waits for pending saves. */
export function useLocking() {
  return useSyncExternalStore(
    (onChange) => {
      lockingListeners.add(onChange);
      return () => lockingListeners.delete(onChange);
    },
    () => locking,
  );
}

/**
 * Locks now (LOCK-7, SAVE-1): saves pending changes first (journal drafts, queued habit and
 * duty writes), then the app closes the database and starts again at the lock screen. If
 * something can't be saved within the close guard's limit, it stays unlocked and throws why.
 */
export async function lockNow(
  platform: Pick<PlatformService, 'lockNow' | 'reloadApp'>,
  { flush = flushBeforeClose }: { flush?: () => Promise<{ ok: boolean }> } = {},
) {
  if (locking) return;
  setLocking(true);
  try {
    // The database closes only after the saves settle, so none can lose the race (audit P6).
    const { ok } = await flush();
    if (!ok) throw new DomainError('validation', LOCK_NOT_SAVED);
    await platform.lockNow();
    platform.reloadApp();
  } finally {
    setLocking(false);
  }
}

type Dialog = 'on' | 'change' | 'recovery' | 'off' | null;

/**
 * Settings → Security → App lock (task 18.8): turn on with a PIN or password and a
 * recovery key (LOCK-1, LOCK-4), change it, get a new recovery key, or turn it off (LOCK-6).
 */
export function AppLockSection() {
  const kind = useLockKind();
  const platform = usePlatform();
  const [dialog, setDialog] = useState<Dialog>(null);
  const queryClient = useQueryClient();
  const toast = useToast();
  const done = (message: string) => {
    setDialog(null);
    void queryClient.invalidateQueries({ queryKey: lockKeys.info });
    toast.show(message);
  };

  return (
    <section className="card stack" aria-labelledby="security-lock">
      <h2 id="security-lock">App lock</h2>
      {kind === undefined ? (
        <p className="muted">Loading…</p>
      ) : kind === null ? (
        <>
          <p>
            Ask for a PIN or password whenever Life DB opens. The lock also protects the encryption key
            itself, so someone with a copy of your files can’t read them without it.
          </p>
          <div className="row">
            <button type="button" onClick={() => setDialog('on')}>
              Turn on app lock…
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            Life DB asks for your {secretName(kind)} when it opens. Lock it any time with the{' '}
            <strong>Lock</strong> button in the menu or <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> (
            <kbd>⌘</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> on a Mac).
          </p>
          <div className="row">
            <button type="button" className="secondary" onClick={() => setDialog('change')}>
              Change {secretName(kind)}…
            </button>
            <button type="button" className="secondary" onClick={() => setDialog('recovery')}>
              New recovery key…
            </button>
            <button type="button" className="secondary" onClick={() => setDialog('off')}>
              Turn off…
            </button>
            <button type="button" className="secondary" onClick={() => void lockNow(platform)}>
              Lock now
            </button>
          </div>
        </>
      )}
      <p className="small muted">
        The lock protects your data on this computer and in copies of the data folder. It can’t protect
        against programs running while Life DB is unlocked. A PIN can be guessed by someone with a copy of
        your files and enough time; a long password can’t.
      </p>
      {dialog === 'on' && <TurnOn onClose={() => setDialog(null)} onDone={() => done('App lock is on.')} />}
      {dialog === 'change' && kind && (
        <Change
          kind={kind}
          onClose={() => setDialog(null)}
          onDone={(k) => done(`Your ${secretName(k)} was changed.`)}
        />
      )}
      {dialog === 'recovery' && kind && (
        <NewRecoveryKey
          kind={kind}
          onClose={() => setDialog(null)}
          onDone={() => done('New recovery key saved.')}
        />
      )}
      {dialog === 'off' && kind && (
        <TurnOff kind={kind} onClose={() => setDialog(null)} onDone={() => done('App lock is off.')} />
      )}
    </section>
  );
}

/** The recovery key, with ways to keep it, and a confirmation that it was kept (LOCK-4). */
function RecoveryKeyStep({
  confirmLabel,
  busy,
  error,
  extra,
  onConfirm,
  onCancel,
}: {
  confirmLabel: string;
  busy?: boolean;
  error?: string | null;
  extra?: ReactNode;
  onConfirm(): void;
  onCancel(): void;
}) {
  const platform = usePlatform();
  const toast = useToast();
  const today = useToday();
  const ids = useId();
  const key = useQuery({
    queryKey: ['lock', 'new-recovery-key'],
    queryFn: () => platform.newRecoveryKey(),
    gcTime: 0, // never kept once the dialog closes
  });
  const [saved, setSaved] = useState(false);

  const saveToFile = async () => {
    const path = await platform.pickSavePath({
      title: 'Save recovery key',
      defaultName: 'life-db-recovery-key.txt',
      filters: [{ name: 'Text file', extensions: ['txt'] }],
    });
    if (!path) return;
    await platform.writeExport(
      path,
      `Life DB recovery key\n\n${key.data}\n\nCreated ${today}. It unlocks Life DB on that computer if you forget ` +
        `your PIN or password. Keep it somewhere safe, away from the computer.\n`,
    );
    toast.show('Recovery key saved.');
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (saved) onConfirm();
      }}
    >
      <div className="dialog-body stack-sm">
        <p>
          If you forget your PIN or password, this key is the only way back in. Write it down or save it
          somewhere other than this computer.
        </p>
        <output className="recovery-key" aria-label="Recovery key">
          {key.data ?? '…'}
        </output>
        <div className="row">
          <button
            type="button"
            className="secondary"
            disabled={!key.data}
            onClick={() =>
              void navigator.clipboard
                .writeText(key.data!)
                .then(() => toast.show('Recovery key copied.'))
                .catch((e: unknown) => toast.error(e))
            }
          >
            Copy
          </button>
          <button
            type="button"
            className="secondary"
            disabled={!key.data}
            onClick={() => void saveToFile().catch((e: unknown) => toast.error(e))}
          >
            Save to file…
          </button>
        </div>
        <p className="small">
          <strong>If you lose both your PIN or password and this key, your data can’t be recovered</strong>,
          except from an export you made earlier.
        </p>
        <label className="row check-row">
          <input
            type="checkbox"
            id={`${ids}-saved`}
            checked={saved}
            onChange={(e) => setSaved(e.target.checked)}
          />
          <span>I’ve saved my recovery key</span>
        </label>
        {extra}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="dialog-actions">
        <button type="button" className="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="submit" disabled={busy || !saved || !key.data}>
          {confirmLabel}
        </button>
      </div>
    </form>
  );
}

function TurnOn({ onClose, onDone }: { onClose(): void; onDone(): void }) {
  const platform = usePlatform();
  const [chosen, setChosen] = useState<{ kind: LockKind; secret: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      title={chosen ? 'Save your recovery key' : 'Turn on app lock'}
      stepKey={chosen ? 'key' : 'secret'}
      onClose={busy ? undefined : onClose}
    >
      {!chosen ? (
        <NewSecretForm
          submitLabel="Next"
          onSubmit={(kind, secret) => setChosen({ kind, secret })}
          onCancel={onClose}
        />
      ) : (
        <RecoveryKeyStep
          confirmLabel={busy ? 'Turning on…' : 'Turn on app lock'}
          busy={busy}
          error={error}
          onCancel={onClose}
          onConfirm={() => {
            setBusy(true);
            setError(null);
            platform
              .enableLock(chosen.kind, chosen.secret)
              .then(onDone)
              .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
              .finally(() => setBusy(false));
          }}
        />
      )}
    </Modal>
  );
}

/** The current PIN or password, asked before changing anything (LOCK-6). */
function CurrentSecret({
  kind,
  value,
  onChange,
}: {
  kind: LockKind;
  value: string;
  onChange(v: string): void;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>Current {secretName(kind)}</label>
      <input
        id={id}
        type="password"
        inputMode={kind === 'pin' ? 'numeric' : undefined}
        autoComplete="current-password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** Runs a proof-checked action; returns whether it went through. */
function useChecked(kind: LockKind) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<LockCheck>, onOk: () => void) => {
    setBusy(true);
    setError(null);
    try {
      const check = await fn();
      const message = checkMessage(check, `current ${secretName(kind)}`);
      if (message) setError(message);
      else onOk();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function Change({ kind, onClose, onDone }: { kind: LockKind; onClose(): void; onDone(k: LockKind): void }) {
  const platform = usePlatform();
  const [current, setCurrent] = useState('');
  const { busy, error, run } = useChecked(kind);
  return (
    <Modal title={`Change ${secretName(kind)}`} stepKey="change" onClose={busy ? undefined : onClose}>
      <NewSecretForm
        initialKind={kind}
        submitLabel={busy ? 'Saving…' : 'Save'}
        busy={busy}
        error={error}
        extra={<CurrentSecret kind={kind} value={current} onChange={setCurrent} />}
        onCancel={onClose}
        onSubmit={(k, secret) =>
          void run(
            () => platform.changeLock({ secret: current }, k, secret),
            () => onDone(k),
          )
        }
      />
    </Modal>
  );
}

function NewRecoveryKey({ kind, onClose, onDone }: { kind: LockKind; onClose(): void; onDone(): void }) {
  const platform = usePlatform();
  const [current, setCurrent] = useState('');
  const { busy, error, run } = useChecked(kind);
  return (
    <Modal title="New recovery key" stepKey="recovery" onClose={busy ? undefined : onClose}>
      <RecoveryKeyStep
        confirmLabel={busy ? 'Saving…' : 'Use this key'}
        busy={busy}
        error={error}
        extra={
          <>
            <p className="small muted">Your old recovery key stops working once you use this one.</p>
            <CurrentSecret kind={kind} value={current} onChange={setCurrent} />
          </>
        }
        onCancel={onClose}
        onConfirm={() => void run(() => platform.replaceRecoveryKey({ secret: current }), onDone)}
      />
    </Modal>
  );
}

function TurnOff({ kind, onClose, onDone }: { kind: LockKind; onClose(): void; onDone(): void }) {
  const platform = usePlatform();
  const [current, setCurrent] = useState('');
  const { busy, error, run } = useChecked(kind);
  return (
    <Modal title="Turn off app lock?" stepKey="off" onClose={busy ? undefined : onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (current) void run(() => platform.disableLock({ secret: current }), onDone);
        }}
      >
        <div className="dialog-body stack-sm">
          <p>
            Life DB will open without asking, and the encryption key goes back into your system’s keychain, as
            before. Your recovery key stops working.
          </p>
          <CurrentSecret kind={kind} value={current} onChange={setCurrent} />
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="danger" disabled={busy || !current}>
            {busy ? 'Turning off…' : 'Turn off'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
