import { useId, useState, type FormEvent } from 'react';
import { useAccountActions } from './hooks';
import { aprInput, parseApr } from './debtText';
import { KIND_LABELS } from './labels';
import { ACCOUNT_KINDS, isDebtKind, type Account, type AccountKind, type Cents } from '@/domain/types';
import { formatPlainAmount, parseAmount } from '@/domain/services/money';
import { useToday } from '@/features/settings/hooks';
import { Field } from '@/ui/Field';
import { Modal } from '@/ui/Modal';

const ZERO = /^\$?0*(?:\.0{0,2})?$/;

/** A starting balance as typed: may be zero or (not for a debt's amount owed) negative. */
export function parseBalance(text: string): Cents | null {
  const t = text.trim().replace(/^[−-]/, '');
  const negative = t !== text.trim();
  if (ZERO.test(t)) return 0;
  const cents = parseAmount(t);
  return cents === null ? null : negative ? -cents : cents;
}

/** The balance field shows what's owed for a debt (stored negative), the balance otherwise. */
const shown = (kind: AccountKind, stored: Cents) => (isDebtKind(kind) ? -stored : stored);

type Errors = Partial<Record<'name' | 'balance' | 'date' | 'apr' | 'payment', string>>;

/**
 * Add or edit an account (MNY-3, design §4.7). Debts (credit card, loan, mortgage) ask for the
 * amount owed, and have an optional APR and monthly payment (DEBT-1, DEBT-2).
 */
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
  const [apr, setApr] = useState(account?.aprBps !== undefined ? aprInput(account.aprBps) : '');
  const [payment, setPayment] = useState(
    account?.monthlyPaymentCents !== undefined ? formatPlainAmount(account.monthlyPaymentCents) : '',
  );
  const [errors, setErrors] = useState<Errors>({});
  const busy = actions.create.isPending || actions.update.isPending;
  const owed = isDebtKind(kind);

  /** Changing to or from a debt keeps the stored balance and relabels it (design §4.7). */
  const changeKind = (next: AccountKind) => {
    const value = parseBalance(balance);
    if (value !== null && value !== 0 && isDebtKind(next) !== owed) setBalance(formatPlainAmount(-value));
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
    const aprBps = owed && apr.trim() ? parseApr(apr) : undefined;
    if (aprBps === null) errs.apr = 'Enter an APR from 0 to 99.99, like 6.5.';
    const paymentCents = owed && payment.trim() ? parseAmount(payment) : undefined;
    if (paymentCents === null) errs.payment = 'Enter a monthly payment, like 450, or leave it empty.';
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
        await actions.update.mutateAsync({
          id: account.id,
          patch: {
            ...input,
            note: note.trim() || null,
            aprBps: aprBps ?? null,
            monthlyPaymentCents: paymentCents ?? null,
          },
        });
      else
        await actions.create.mutateAsync({
          ...input,
          note: note.trim() || undefined,
          aprBps: aprBps ?? undefined,
          monthlyPaymentCents: paymentCents ?? undefined,
        });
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
          {owed && (
            <>
              <Field label="APR (%)" id={`${ids}-apr`} hint="optional" error={errors.apr}>
                <input
                  id={`${ids}-apr`}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="e.g. 6.5"
                  value={apr}
                  aria-invalid={!!errors.apr}
                  onChange={(e) => setApr(e.target.value)}
                />
              </Field>
              <Field label="Monthly payment" id={`${ids}-payment`} hint="optional" error={errors.payment}>
                <input
                  id={`${ids}-payment`}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="$0.00"
                  value={payment}
                  aria-invalid={!!errors.payment}
                  onChange={(e) => setPayment(e.target.value)}
                />
              </Field>
            </>
          )}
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
