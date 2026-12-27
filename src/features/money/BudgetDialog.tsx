import { useId, useState, type FormEvent } from 'react';
import { useBudgetActions, useBudgets, useMoneyCategories } from './hooks';
import { monthLabel } from './labels';
import { amountFor, budgetId } from '@/domain/services/budgets';
import { addMonths, monthOf } from '@/domain/services/dates';
import { AMOUNT_RANGE_MESSAGE, formatPlainAmount, parseAmount } from '@/domain/services/money';
import type { ISOMonth, UUID } from '@/domain/types';
import { useToday } from '@/features/settings/hooks';
import { ConfirmDialog } from '@/ui/ConfirmDialog';
import { Field } from '@/ui/Field';
import { Modal } from '@/ui/Modal';

/** `'total'` is the total budget (All spending); anything else a category's ID. */
type For = 'total' | UUID;
const categoryOf = (f: For): UUID | null => (f === 'total' ? null : f);

/** "Remove the Dining out budget from December 2026 on? Earlier months keep it." */
export const removeText = (name: string, from: ISOMonth) =>
  `Remove the ${name} budget from ${monthLabel(from)} on? Earlier months keep it.`;

/**
 * Set, change or remove a budget (BUD-3, BUD-4, BUD-10, design §4.3). Changes apply from this
 * month or next month on; past months open read-only, since they keep the budgets they had.
 */
export function BudgetDialog({
  month,
  editing,
  preset,
  onClose,
  onGoToCurrent,
}: {
  /** The month shown on the tab. */
  month: ISOMonth;
  /** The budget to change: its category, or null for the total. */
  editing?: { categoryId: UUID | null };
  /** *Set budget* from a Not budgeted row: that category. */
  preset?: UUID;
  onClose(): void;
  onGoToCurrent(): void;
}) {
  const ids = useId();
  const current = monthOf(useToday());
  const next = addMonths(current, 1);
  const actions = useBudgetActions();
  const data = useBudgets().data;
  const categories = useMoneyCategories().data ?? [];
  const rows = data?.rows ?? [];
  const rowsOf = (f: For) => rows.filter((r) => r.budgetId === budgetId(categoryOf(f)));
  const past = month < current;

  const [start, setStart] = useState<ISOMonth>(month === next ? next : current);
  const initialFor: For | '' = editing ? (editing.categoryId ?? 'total') : (preset ?? '');
  const [forId, setFor] = useState<For | ''>(initialFor);
  const existing = editing ? amountFor(rowsOf(initialFor as For), past ? month : start) : null;
  const [amount, setAmount] = useState(existing ? formatPlainAmount(existing.amountCents) : '');
  const [carryOver, setCarryOver] = useState(existing?.carryOver ?? false);
  const [error, setError] = useState<{ for?: string; amount?: string }>({});
  const [confirmRemove, setConfirmRemove] = useState(false);
  const busy = actions.set.isPending || actions.remove.isPending;

  const nameOf = (f: For) =>
    f === 'total' ? 'total' : (categories.find((c) => c.id === f)?.name ?? 'category');
  const title = editing
    ? editing.categoryId === null
      ? 'Total budget'
      : `${nameOf(editing.categoryId)} budget`
    : 'Set budget';

  /** BUD-1: All spending, or an expense category with no budget from the start month. */
  const free = (f: For) => amountFor(rowsOf(f), start) === null;
  const choices = categories.filter(
    (c) => c.kind === 'expense' && (!c.archivedAt || c.id === forId) && (free(c.id) || c.id === forId),
  );

  if (past)
    return (
      <Modal title={title} stepKey="past" onClose={onClose}>
        <div className="stack">
          <p>Past months keep the budgets they had. Change budgets from this month on.</p>
          {existing && (
            <p className="muted">
              In {monthLabel(month)}: {formatPlainAmount(existing.amountCents)}
              {existing.carryOver ? ', carrying over' : ''}.
            </p>
          )}
          <div className="dialog-actions">
            <button type="button" className="secondary" onClick={onClose}>
              Close
            </button>
            <button type="button" autoFocus data-autofocus onClick={onGoToCurrent}>
              Go to {monthLabel(current)}
            </button>
          </div>
        </div>
      </Modal>
    );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const cents = parseAmount(amount);
    const errs = {
      for: forId === '' ? 'Pick what the budget is for.' : undefined,
      amount: cents === null ? AMOUNT_RANGE_MESSAGE : undefined,
    };
    setError(errs);
    if (errs.for || errs.amount) {
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`[data-form="${ids}"] [aria-invalid="true"]`)?.focus(),
      );
      return;
    }
    try {
      await actions.set.mutateAsync({
        categoryId: categoryOf(forId as For),
        fromMonth: start,
        amountCents: cents!,
        carryOver,
      });
      onClose();
    } catch {
      // The toast told why; keep what was typed.
    }
  };

  return (
    <Modal title={title} stepKey="form" onClose={busy ? undefined : onClose}>
      <form className="stack" data-form={ids} onSubmit={(e) => void submit(e)} noValidate>
        <div className="form-grid">
          {!editing && (
            <Field label="For" id={`${ids}-for`} error={error.for}>
              <select
                id={`${ids}-for`}
                value={forId}
                aria-invalid={!!error.for}
                autoFocus={!preset}
                data-autofocus={!preset || undefined}
                onChange={(e) => setFor(e.target.value)}
              >
                <option value="" disabled>
                  Pick one
                </option>
                {(free('total') || forId === 'total') && <option value="total">All spending</option>}
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Amount" id={`${ids}-amount`} error={error.amount} hint="a month">
            <input
              id={`${ids}-amount`}
              inputMode="decimal"
              autoComplete="off"
              placeholder="$0.00"
              value={amount}
              autoFocus={!!editing || !!preset}
              data-autofocus={!!editing || !!preset || undefined}
              aria-invalid={!!error.amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
        </div>
        <label className="check-row row">
          <input type="checkbox" checked={carryOver} onChange={(e) => setCarryOver(e.target.checked)} />
          <span>Carry over: add what’s left to next month, take overspending from it</span>
        </label>
        <fieldset className="field">
          <legend>Starts</legend>
          <div className="segmented">
            {[
              [current, 'This month'],
              [next, 'Next month'],
            ].map(([m, label]) => (
              <label key={m} className={start === m ? 'on' : undefined}>
                <input
                  type="radio"
                  name={`${ids}-start`}
                  checked={start === m}
                  onChange={() => setStart(m!)}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="muted small">Applies from {monthLabel(start)} on.</p>
        <div className="dialog-actions">
          {editing && existing && (
            <button
              type="button"
              className="danger push-left"
              disabled={busy}
              onClick={() => setConfirmRemove(true)}
            >
              Remove budget
            </button>
          )}
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
      {confirmRemove && editing && (
        <ConfirmDialog
          title="Remove budget?"
          confirmLabel="Remove budget"
          danger
          busy={busy}
          onCancel={() => setConfirmRemove(false)}
          onConfirm={() =>
            void actions.remove
              .mutateAsync({ categoryId: editing.categoryId, fromMonth: start })
              .then(onClose, () => setConfirmRemove(false))
          }
        >
          <p>{removeText(nameOf(editing.categoryId ?? 'total'), start)}</p>
        </ConfirmDialog>
      )}
    </Modal>
  );
}
