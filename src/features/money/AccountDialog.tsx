import { useId, useState, type FormEvent } from 'react';
import { useAccountActions } from './hooks';
import { KIND_LABELS } from './labels';
import { ACCOUNT_KINDS, type Account, type AccountKind, type Cents } from '@/domain/types';
import { formatPlainAmount, parseAmount } from '@/domain/services/money';
import { useToday } from '@/features/settings/hooks';
import { Field } from '@/ui/Field';
import { Modal } from '@/ui/Modal';

const ZERO = /^\$?0*(?:\.0{0,2})?$/;

/** A starting balance as typed: may be zero or (not for a credit card's amount owed) negative. */
export function parseBalance(text: string): Cents | null {
  const t = text.trim().replace(/^[−-]/, '');
  const negative = t !== text.trim();
  if (ZERO.test(t)) return 0;
  const cents = parseAmount(t);
  return cents === null ? null : negative ? -cents : cents;
}

/** The balance field shows what's owed for a credit card (stored negative), the balance otherwise. */
const shown = (kind: AccountKind, stored: Cents) => (kind === 'credit_card' ? -stored : stored);

type Errors = Partial<Record<'name' | 'balance' | 'date', string>>;

/** Add or edit an account (MNY-3, design §4.7). */
export function AccountDialog({ account, onClose }: { account?: Account; onClose(): void }) {
  const ids = useId();
  const today = useToday();
  const actions = useAccountActions();
  const [name, setName] = useState(account?.name ?? '');
  const [kind, setKind] = useState<AccountKind>(account?.kind ?? 'checking');
  const [balance, setBalance] = useState(
    account ? formatPlainAmount(shown(account.kind, account.openingBalanceCents)) : '',
  );
  const [date, setDate] = useState(account?.openingDate ?? today);
  const [note, setNote] = useState(account?.note ?? '');
  const [errors, setErrors] = useState<Errors>({});
  const busy = actions.create.isPending || actions.update.isPending;
  const owed = kind === 'credit_card';

  /** Changing to or from a credit card keeps the stored balance and relabels it (design §4.7). */
  const changeKind = (next: AccountKind) => {
    const value = parseBalance(balance);
    if (value !== null && value !== 0 && (next === 'credit_card') !== owed)
      setBalance(formatPlainAmount(-value));
    setKind(next);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Errors = {};
    if (!name.trim()) errs.name = 'Give the account a name.';
    const value = parseBalance(balance);
    if (value === null || (owed && value < 0))
      errs.balance = owed
        ? 'Enter the amount owed, like 1,240.50, or 0.'
        : 'Enter a starting balance, like 3,204.18, −80 or 0.';
    if (!date) errs.date = 'Pick the date the balance applies from.';
    setErrors(errs);
    if (Object.keys(errs).length) {
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`[data-form="${ids}"] [aria-invalid="true"]`)?.focus(),
      );
      return;
    }
    const input = {
      name: name.trim(),
      kind,
      openingBalanceCents: owed ? -value! : value!,
      openingDate: date,
    };
    try {
      if (account)
        await actions.update.mutateAsync({ id: account.id, patch: { ...input, note: note.trim() || null } });
      else await actions.create.mutateAsync({ ...input, note: note.trim() || undefined });
      onClose();
    } catch {
      // The toast told why; keep what was typed.
    }
  };

  return (
    <Modal
      title={account ? 'Edit account' : 'Add account'}
      stepKey="form"
      onClose={busy ? undefined : onClose}
    >
      <form className="stack" data-form={ids} onSubmit={(e) => void submit(e)} noValidate>
        <div className="form-grid">
          <Field label="Name" id={`${ids}-name`} error={errors.name}>
            <input
              id={`${ids}-name`}
              autoFocus
              data-autofocus
              maxLength={80}
              placeholder="e.g. Checking"
              value={name}
              aria-invalid={!!errors.name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Kind" id={`${ids}-kind`}>
            <select
              id={`${ids}-kind`}
              value={kind}
              onChange={(e) => changeKind(e.target.value as AccountKind)}
            >
              {ACCOUNT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label={owed ? 'Amount owed' : 'Starting balance'}
            id={`${ids}-balance`}
            error={errors.balance}
          >
            <input
              id={`${ids}-balance`}
              inputMode="decimal"
              autoComplete="off"
              placeholder="$0.00"
              value={balance}
              aria-invalid={!!errors.balance}
              onChange={(e) => setBalance(e.target.value)}
            />
          </Field>
          <Field label="As of" id={`${ids}-date`} error={errors.date}>
            <input
              id={`${ids}-date`}
              type="date"
              value={date}
              aria-invalid={!!errors.date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
        </div>
        <Field label="Note" id={`${ids}-note`} hint="optional">
          <textarea
            id={`${ids}-note`}
            rows={2}
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        <div className="dialog-actions">
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={busy}>
            {busy ? 'Saving…' : account ? 'Save' : 'Add account'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
