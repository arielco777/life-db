import { useId, useState, type FormEvent } from 'react';
import {
  useAccounts,
  useMoneyCategories,
  useRecurringActions,
  useRecurringItems,
  useTransactionActions,
} from './hooks';
import { TYPE_LABELS } from './labels';
import type { NewTransaction } from '@/domain/repositories';
import { AMOUNT_RANGE_MESSAGE, formatPlainAmount, parseAmount } from '@/domain/services/money';
import { StaleOccurrenceError } from '@/domain/errors';
import type { ISODate, RecurringItem, Transaction, TransactionType, UUID } from '@/domain/types';
import { useFormatDate, useToday } from '@/features/settings/hooks';
import { useToast } from '@/ui/Toast';
import { ConfirmDialog } from '@/ui/ConfirmDialog';
import { Field } from '@/ui/Field';
import { Modal } from '@/ui/Modal';

/** MNY-7: the last type and account used, for this session only (not a setting). */
const last: { type: TransactionType; accountId?: UUID } = { type: 'expense' };

interface Draft {
  type: TransactionType;
  amount: string;
  date: string;
  accountId: string;
  toAccountId: string;
  categoryId: string;
  description: string;
  note: string;
  recurringId: string;
}

type Errors = Partial<Record<'amount' | 'date' | 'accountId' | 'toAccountId', string>>;

const TYPES: TransactionType[] = ['expense', 'income', 'transfer'];

/** Record mode (MNY-17): filled in from the item, dated the due date or today when it's still ahead. */
function draftOfItem(item: RecurringItem, due: ISODate, today: ISODate): Draft {
  return {
    type: item.type,
    amount: formatPlainAmount(item.amountCents),
    date: due <= today ? due : today,
    accountId: item.accountId,
    toAccountId: item.toAccountId ?? '',
    categoryId: item.categoryId ?? '',
    description: item.name,
    note: '',
    recurringId: item.id,
  };
}

function draftOf(t: Transaction | undefined, today: string, onlyAccount?: UUID): Draft {
  return {
    type: t?.type ?? last.type,
    amount: t ? formatPlainAmount(t.amountCents) : '',
    date: t?.date ?? today,
    accountId: t?.accountId ?? last.accountId ?? onlyAccount ?? '',
    toAccountId: t?.toAccountId ?? '',
    categoryId: t?.categoryId ?? '',
    description: t?.description ?? '',
    note: t?.note ?? '',
    recurringId: t?.recurringId ?? '',
  };
}

/**
 * Add or edit a transaction (MNY-6..8, MNY-19, design §4.3), or record a recurring item's due
 * occurrence (`record`, MNY-17). The type comes first; switching it keeps amount, date and
 * description and clears what doesn't fit the new type.
 */
export function TransactionDialog({
  transaction,
  record,
  onClose,
}: {
  transaction?: Transaction;
  record?: { item: RecurringItem; due: ISODate };
  onClose(): void;
}) {
  const ids = useId();
  const today = useToday();
  const fmt = useFormatDate();
  const toast = useToast();
  const recurring = useRecurringActions();
  const accounts = useAccounts().data ?? [];
  const categories = useMoneyCategories().data ?? [];
  const items = useRecurringItems().data ?? [];
  const actions = useTransactionActions();
  const live = accounts.filter((a) => !a.archivedAt);
  const lastAccount =
    last.accountId && live.some((a) => a.id === last.accountId) ? last.accountId : undefined;
  const [d, setD] = useState<Draft>(() => {
    if (record) return draftOfItem(record.item, record.due, today);
    const draft = draftOf(transaction, today, live.length === 1 ? live[0]!.id : undefined);
    return transaction
      ? draft
      : { ...draft, accountId: lastAccount ?? (live.length === 1 ? live[0]!.id : '') };
  });
  const [errors, setErrors] = useState<Errors>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saved, setSaved] = useState(0);
  const busy =
    actions.create.isPending ||
    actions.update.isPending ||
    actions.remove.isPending ||
    recurring.record.isPending;
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));

  const setType = (type: TransactionType) =>
    setD((x) => {
      const cat = categories.find((c) => c.id === x.categoryId);
      const item = items.find((i) => i.id === x.recurringId);
      return {
        ...x,
        type,
        categoryId: type !== 'transfer' && cat?.kind === type ? x.categoryId : '',
        recurringId: item?.type === type ? x.recurringId : '',
        toAccountId: type === 'transfer' ? x.toAccountId : '',
      };
    });

  // Pickers list what's live, plus whatever this transaction already uses (archived, stopped, deleted).
  const accountChoices = accounts.filter(
    (a) =>
      !a.archivedAt ||
      a.id === transaction?.accountId ||
      a.id === transaction?.toAccountId ||
      a.id === record?.item.accountId ||
      a.id === record?.item.toAccountId,
  );
  const categoryChoices = categories.filter(
    (c) => c.kind === d.type && (!c.archivedAt || c.id === transaction?.categoryId),
  );
  const itemChoices = items.filter(
    (i) =>
      i.type === d.type &&
      ((!i.stoppedAt && !i.deletedAt) || i.id === transaction?.recurringId || i.id === record?.item.id),
  );
  const itemLabel = (i: (typeof items)[number]) =>
    i.deletedAt ? `${i.name} (deleted)` : i.stoppedAt ? `${i.name} (stopped)` : i.name;

  const check = (): NewTransaction | null => {
    const e: Errors = {};
    const cents = parseAmount(d.amount);
    if (cents === null) e.amount = AMOUNT_RANGE_MESSAGE;
    if (!d.date) e.date = 'Pick a date.';
    else if (d.date > today) e.date = 'Pick today or an earlier date.';
    if (!d.accountId)
      e.accountId = d.type === 'transfer' ? 'Pick the account it leaves.' : 'Pick an account.';
    if (d.type === 'transfer') {
      if (!d.toAccountId) e.toAccountId = 'Pick the account it goes to.';
      else if (d.toAccountId === d.accountId) e.toAccountId = 'Pick two different accounts.';
    }
    setErrors(e);
    if (Object.keys(e).length) {
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`[data-form="${ids}"] [aria-invalid="true"]`)?.focus(),
      );
      return null;
    }
    const transfer = d.type === 'transfer';
    return {
      type: d.type,
      amountCents: cents!,
      date: d.date,
      accountId: d.accountId,
      toAccountId: transfer ? d.toAccountId : undefined,
      categoryId: transfer ? undefined : d.categoryId || undefined,
      recurringId: d.recurringId || undefined,
      description: d.description.trim() || undefined,
      note: d.note.trim() || undefined,
    };
  };

  const save = async (another: boolean) => {
    const input = check();
    if (!input) return;
    try {
      if (record) {
        await recurring.record.mutateAsync({ id: record.item.id, occurrence: record.due, input });
      } else if (transaction) {
        await actions.update.mutateAsync({
          id: transaction.id,
          patch: {
            ...input,
            toAccountId: input.toAccountId ?? null,
            categoryId: input.categoryId ?? null,
            recurringId: input.recurringId ?? null,
            description: input.description ?? null,
            note: input.note ?? null,
          },
        });
      } else {
        await actions.create.mutateAsync(input);
        last.type = input.type;
        last.accountId = input.accountId;
      }
    } catch (e) {
      if (!(e instanceof StaleOccurrenceError)) return; // The toast told why; keep what was typed.
      // Recorded or skipped from another view meanwhile: nothing was written (design §4.2).
      toast.show(`${record!.item.name} was already recorded for ${fmt(record!.due, false)}.`);
      return onClose();
    }
    if (!another) return onClose();
    setD((x) => ({ ...x, amount: '', description: '', note: '' }));
    setSaved((n) => n + 1);
    requestAnimationFrame(() => document.getElementById(`${ids}-amount`)?.focus());
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save(false);
  };

  return (
    <Modal
      title={
        record
          ? `Record ${record.item.name} · due ${fmt(record.due, false)}`
          : transaction
            ? 'Edit transaction'
            : 'Add transaction'
      }
      stepKey="form"
      onClose={busy ? undefined : onClose}
    >
      <form className="stack" data-form={ids} onSubmit={submit} noValidate>
        <fieldset className="field">
          <legend>Type</legend>
          <div className="segmented">
            {TYPES.map((t) => (
              <label key={t} className={d.type === t ? 'on' : undefined}>
                <input
                  type="radio"
                  name={`${ids}-type`}
                  checked={d.type === t}
                  disabled={!!record && t !== d.type}
                  onChange={() => setType(t)}
                />
                {TYPE_LABELS[t]}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="form-grid">
          <Field label="Amount" id={`${ids}-amount`} error={errors.amount}>
            <input
              id={`${ids}-amount`}
              inputMode="decimal"
              autoComplete="off"
              autoFocus
              data-autofocus
              placeholder="$0.00"
              value={d.amount}
              aria-invalid={!!errors.amount}
              onChange={(e) => set('amount', e.target.value)}
            />
          </Field>
          <Field label="Date" id={`${ids}-date`} error={errors.date}>
            <input
              id={`${ids}-date`}
              type="date"
              max={today}
              value={d.date}
              aria-invalid={!!errors.date}
              onChange={(e) => set('date', e.target.value)}
            />
          </Field>
          <Field
            label={d.type === 'transfer' ? 'From' : 'Account'}
            id={`${ids}-account`}
            error={errors.accountId}
          >
            <select
              id={`${ids}-account`}
              value={d.accountId}
              aria-invalid={!!errors.accountId}
              onChange={(e) => set('accountId', e.target.value)}
            >
              <option value="">Choose…</option>
              {accountChoices.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </Field>
          {d.type === 'transfer' ? (
            <Field label="To" id={`${ids}-to`} error={errors.toAccountId}>
              <select
                id={`${ids}-to`}
                value={d.toAccountId}
                aria-invalid={!!errors.toAccountId}
                onChange={(e) => set('toAccountId', e.target.value)}
              >
                <option value="">Choose…</option>
                {accountChoices.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <Field label="Category" id={`${ids}-cat`}>
              <select
                id={`${ids}-cat`}
                value={d.categoryId}
                onChange={(e) => set('categoryId', e.target.value)}
              >
                <option value="">Uncategorized</option>
                {categoryChoices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        <Field label="Description" id={`${ids}-desc`} hint="optional">
          <input
            id={`${ids}-desc`}
            maxLength={200}
            placeholder={d.type === 'income' ? 'e.g. Acme payroll' : 'e.g. Trader Joe’s'}
            value={d.description}
            onChange={(e) => set('description', e.target.value)}
          />
        </Field>
        <Field label="Note" id={`${ids}-note`} hint="optional">
          <textarea
            id={`${ids}-note`}
            rows={2}
            maxLength={1000}
            value={d.note}
            onChange={(e) => set('note', e.target.value)}
          />
        </Field>
        {(d.type !== 'transfer' || itemChoices.length > 0) && (
          <Field label="Recurring item" id={`${ids}-rec`} hint="optional">
            <select
              id={`${ids}-rec`}
              value={d.recurringId}
              disabled={!!record}
              onChange={(e) => set('recurringId', e.target.value)}
            >
              <option value="">None</option>
              {itemChoices.map((i) => (
                <option key={i.id} value={i.id}>
                  {itemLabel(i)}
                </option>
              ))}
            </select>
          </Field>
        )}
        {saved > 0 && (
          <p className="small" role="status">
            {saved === 1 ? 'Saved.' : `Saved ${saved}.`} Add the next one.
          </p>
        )}
        <div className="dialog-actions">
          {transaction && (
            <button
              type="button"
              className="danger push-left"
              disabled={busy}
              onClick={() => setConfirmDelete(true)}
            >
              Delete
            </button>
          )}
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          {!transaction && !record && (
            <button type="button" className="secondary" disabled={busy} onClick={() => void save(true)}>
              Save and add another
            </button>
          )}
          <button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
      {confirmDelete && transaction && (
        <ConfirmDialog
          title="Delete this transaction?"
          confirmLabel="Delete"
          danger
          busy={busy}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() =>
            void actions.remove.mutateAsync(transaction.id).then(onClose, () => setConfirmDelete(false))
          }
        >
          <p>This can’t be undone.</p>
        </ConfirmDialog>
      )}
    </Modal>
  );
}
