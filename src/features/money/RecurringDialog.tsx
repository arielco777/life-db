import { useId, useState, type FormEvent } from 'react';
import { useAccounts, useMoneyCategories, useRecurringActions, useRecurringUsage } from './hooks';
import { TYPE_LABELS } from './labels';
import { AMOUNT_RANGE_MESSAGE, formatPlainAmount, parseAmount } from '@/domain/services/money';
import { nextOnOrAfter, occurrence } from '@/domain/services/recurring';
import type { Frequency, ISODate, RecurringItem, TransactionType } from '@/domain/types';
import { useFormatDate, useToday } from '@/features/settings/hooks';
import { ConfirmDialog } from '@/ui/ConfirmDialog';
import { Field } from '@/ui/Field';
import { Modal } from '@/ui/Modal';

const FREQUENCIES: [Frequency, string][] = [
  ['weekly', 'Every week'],
  ['monthly', 'Every month'],
  ['yearly', 'Every year'],
];
const KINDS: TransactionType[] = ['expense', 'income', 'transfer'];

/**
 * The occurrences *Next due* can be set to (design §3.1): the two before today's default (when
 * the schedule has them) and six after it, plus the item's current one.
 */
export function nextDueChoices(
  schedule: { frequency: Frequency; firstDate: ISODate },
  today: ISODate,
  current?: ISODate,
): ISODate[] {
  const start = nextOnOrAfter(schedule, today);
  let n = 0;
  while (occurrence(schedule, n) < start) n++;
  const out = new Set<ISODate>();
  for (let i = Math.max(0, n - 2); i <= n + 6; i++) out.add(occurrence(schedule, i));
  if (current) out.add(current);
  return [...out].sort();
}

type Errors = Partial<Record<'name' | 'amount' | 'accountId' | 'toAccountId' | 'firstDate', string>>;

/**
 * Add or edit a recurring item (MNY-15, MNY-16, MNY-20, design §4.5): name, type, usual amount,
 * account (From and To for a transfer, which has no category), category, schedule, *Next due*
 * and note; in edit mode Stop/Resume and Delete.
 */
export function RecurringDialog({ item, onClose }: { item?: RecurringItem; onClose(): void }) {
  const ids = useId();
  const today = useToday();
  const fmt = useFormatDate();
  const accounts = useAccounts().data ?? [];
  const categories = useMoneyCategories().data ?? [];
  const actions = useRecurringActions();
  const usage = useRecurringUsage(item?.id ?? '').data;
  const live = accounts.filter(
    (a) => !a.archivedAt || a.id === item?.accountId || a.id === item?.toAccountId,
  );
  const [name, setName] = useState(item?.name ?? '');
  const [type, setType] = useState<TransactionType>(item?.type ?? 'expense');
  const [amount, setAmount] = useState(item ? formatPlainAmount(item.amountCents) : '');
  const [accountId, setAccountId] = useState(item?.accountId ?? (live.length === 1 ? live[0]!.id : ''));
  const [toAccountId, setToAccountId] = useState(item?.toAccountId ?? '');
  const [categoryId, setCategoryId] = useState(item?.categoryId ?? '');
  const [frequency, setFrequency] = useState<Frequency>(item?.frequency ?? 'monthly');
  const [firstDate, setFirstDate] = useState(item?.firstDate ?? today);
  /** Empty: the default, the first occurrence on or after today (or the item's own when unchanged). */
  const [nextDue, setNextDue] = useState('');
  const [note, setNote] = useState(item?.note ?? '');
  const [errors, setErrors] = useState<Errors>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const busy = actions.create.isPending || actions.update.isPending || actions.remove.isPending;

  const scheduleChanged = !item || item.frequency !== frequency || item.firstDate !== firstDate;
  const validFirst = /^\d{4}-\d{2}-\d{2}$/.test(firstDate);
  const schedule = { frequency, firstDate };
  const defaultDue = !validFirst ? '' : scheduleChanged ? nextOnOrAfter(schedule, today) : item!.nextDue;
  const choices = validFirst
    ? nextDueChoices(schedule, today, scheduleChanged ? undefined : item?.nextDue)
    : [];
  const due = nextDue && choices.includes(nextDue) ? nextDue : defaultDue;
  const categoryChoices = categories.filter(
    (c) => c.kind === type && (!c.archivedAt || c.id === item?.categoryId),
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Errors = {};
    const cents = parseAmount(amount);
    if (!name.trim()) errs.name = 'Give the item a name, like Rent.';
    if (cents === null) errs.amount = AMOUNT_RANGE_MESSAGE;
    const transfer = type === 'transfer';
    if (!accountId) errs.accountId = transfer ? 'Pick the account it leaves.' : 'Pick an account.';
    if (transfer && !toAccountId) errs.toAccountId = 'Pick the account it goes to.';
    else if (transfer && toAccountId === accountId) errs.toAccountId = 'Pick two different accounts.';
    if (!validFirst) errs.firstDate = 'Pick the first date.';
    setErrors(errs);
    if (Object.keys(errs).length) {
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`[data-form="${ids}"] [aria-invalid="true"]`)?.focus(),
      );
      return;
    }
    const input = {
      name: name.trim(),
      type,
      amountCents: cents!,
      accountId,
      toAccountId: transfer ? toAccountId : undefined,
      categoryId: (!transfer && categoryId) || undefined,
      frequency,
      firstDate,
      nextDue: due,
    };
    try {
      if (item)
        await actions.update.mutateAsync({
          id: item.id,
          patch: {
            ...input,
            toAccountId: input.toAccountId ?? null,
            categoryId: input.categoryId ?? null,
            note: note.trim() || null,
          },
        });
      else await actions.create.mutateAsync({ ...input, note: note.trim() || undefined });
      onClose();
    } catch {
      // The toast told why; keep what was typed.
    }
  };

  const changeType = (next: TransactionType) => {
    setType(next);
    if (categories.find((c) => c.id === categoryId)?.kind !== next) setCategoryId('');
  };

  return (
    <Modal
      title={item ? `Edit ${item.name}` : 'Add recurring item'}
      stepKey="form"
      onClose={busy ? undefined : onClose}
    >
      <form className="stack" data-form={ids} onSubmit={(e) => void submit(e)} noValidate>
        <fieldset className="field">
          <legend>Type</legend>
          <div className="segmented">
            {KINDS.map((k) => (
              <label key={k} className={type === k ? 'on' : undefined}>
                <input
                  type="radio"
                  name={`${ids}-type`}
                  checked={type === k}
                  onChange={() => changeType(k)}
                />
                {TYPE_LABELS[k]}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="form-grid">
          <Field label="Name" id={`${ids}-name`} error={errors.name}>
            <input
              id={`${ids}-name`}
              autoFocus
              data-autofocus
              maxLength={80}
              placeholder={
                type === 'income' ? 'e.g. Salary' : type === 'transfer' ? 'e.g. Savings' : 'e.g. Rent'
              }
              value={name}
              aria-invalid={!!errors.name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Usual amount" id={`${ids}-amount`} error={errors.amount}>
            <input
              id={`${ids}-amount`}
              inputMode="decimal"
              autoComplete="off"
              placeholder="$0.00"
              value={amount}
              aria-invalid={!!errors.amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <Field
            label={type === 'transfer' ? 'From' : 'Account'}
            id={`${ids}-account`}
            error={errors.accountId}
          >
            <select
              id={`${ids}-account`}
              value={accountId}
              aria-invalid={!!errors.accountId}
              onChange={(e) => setAccountId(e.target.value)}
            >
              <option value="">Choose…</option>
              {live.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </Field>
          {type === 'transfer' ? (
            <Field label="To" id={`${ids}-to`} error={errors.toAccountId}>
              <select
                id={`${ids}-to`}
                value={toAccountId}
                aria-invalid={!!errors.toAccountId}
                onChange={(e) => setToAccountId(e.target.value)}
              >
                <option value="">Choose…</option>
                {live.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <Field label="Category" id={`${ids}-cat`}>
              <select id={`${ids}-cat`} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">Uncategorized</option>
                {categoryChoices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Repeats" id={`${ids}-freq`}>
            <select
              id={`${ids}-freq`}
              value={frequency}
              onChange={(e) => setFrequency(e.target.value as Frequency)}
            >
              {FREQUENCIES.map(([f, label]) => (
                <option key={f} value={f}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="First date" id={`${ids}-first`} error={errors.firstDate}>
            <input
              id={`${ids}-first`}
              type="date"
              value={firstDate}
              aria-invalid={!!errors.firstDate}
              onChange={(e) => setFirstDate(e.target.value)}
            />
          </Field>
          <Field label="Next due" id={`${ids}-next`}>
            <select
              id={`${ids}-next`}
              value={due}
              disabled={!validFirst}
              onChange={(e) => setNextDue(e.target.value)}
            >
              {choices.map((d) => (
                <option key={d} value={d}>
                  {fmt(d)}
                </option>
              ))}
            </select>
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
          {item && (
            <>
              <button
                type="button"
                className="danger push-left"
                disabled={busy || usage === undefined}
                onClick={() => setConfirmDelete(true)}
              >
                Delete
              </button>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void (item.stoppedAt ? actions.resume : actions.stop)
                    .mutateAsync(item.id)
                    .then(onClose, () => {})
                }
              >
                {item.stoppedAt ? 'Resume' : 'Stop'}
              </button>
            </>
          )}
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={busy}>
            {busy ? 'Saving…' : item ? 'Save' : 'Add item'}
          </button>
        </div>
      </form>
      {confirmDelete && item && (
        <ConfirmDialog
          title={`Delete ${item.name}?`}
          confirmLabel="Delete"
          danger
          busy={busy}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() =>
            void actions.remove.mutateAsync(item.id).then(onClose, () => setConfirmDelete(false))
          }
        >
          <p>{deleteText(usage ?? 0)}</p>
        </ConfirmDialog>
      )}
    </Modal>
  );
}

/** MNY-16: "Its 14 recorded transactions are kept and still count as recurring." */
export function deleteText(n: number): string {
  if (n === 0) return 'It has no recorded transactions.';
  return n === 1
    ? 'Its recorded transaction is kept and still counts as recurring.'
    : `Its ${n.toLocaleString()} recorded transactions are kept and still count as recurring.`;
}
