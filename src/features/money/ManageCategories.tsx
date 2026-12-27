import { useId, useState, type FormEvent } from 'react';
import { useBudgets, useMoneyCategories, useMoneyCategoryActions, useMoneyCategoryUsage } from './hooks';
import type { MoneyCategory, MoneyCategoryKind } from '@/domain/types';
import { ConfirmDialog } from '@/ui/ConfirmDialog';
import { Modal } from '@/ui/Modal';

/**
 * MNY-10: "12 transactions use Dining out. They'll become Uncategorized, and its budget is
 * removed." The budget part only when it has one (V1.3.1).
 */
export function deleteCategoryText(name: string, n: number, hasBudget = false): string {
  if (n === 0) return `No transactions use ${name}.${hasBudget ? ' Its budget is removed.' : ''}`;
  const tail = hasBudget ? ', and its budget is removed.' : '.';
  return n === 1
    ? `1 transaction uses ${name}. It will become Uncategorized${tail}`
    : `${n.toLocaleString()} transactions use ${name}. They’ll become Uncategorized${tail}`;
}

/**
 * *Manage categories* (MNY-10, design §4.6): two lists, Expenses and Income, to add, rename,
 * reorder, archive or restore, and delete spending categories.
 */
export function ManageCategories({ onClose }: { onClose(): void }) {
  const [deleting, setDeleting] = useState<MoneyCategory | null>(null);
  return (
    <Modal title="Spending categories" stepKey="list" onClose={deleting ? undefined : onClose}>
      <div className="stack money-categories">
        <KindList kind="expense" title="Expenses" onDelete={setDeleting} />
        <KindList kind="income" title="Income" onDelete={setDeleting} />
      </div>
      <div className="dialog-actions">
        <button type="button" onClick={onClose}>
          Done
        </button>
      </div>
      {deleting && <DeleteCategory category={deleting} onDone={() => setDeleting(null)} />}
    </Modal>
  );
}

function DeleteCategory({ category, onDone }: { category: MoneyCategory; onDone(): void }) {
  const usage = useMoneyCategoryUsage(category.id).data;
  const hasBudget = !!useBudgets().data?.budgets.some((b) => b.categoryId === category.id);
  const { remove } = useMoneyCategoryActions();
  return (
    <ConfirmDialog
      title={`Delete ${category.name}?`}
      confirmLabel="Delete"
      danger
      busy={remove.isPending || usage === undefined}
      onCancel={onDone}
      onConfirm={() => void remove.mutateAsync(category.id).then(onDone, onDone)}
    >
      <p>
        {usage === undefined
          ? 'Counting its transactions…'
          : deleteCategoryText(category.name, usage, hasBudget)}
      </p>
    </ConfirmDialog>
  );
}

function KindList({
  kind,
  title,
  onDelete,
}: {
  kind: MoneyCategoryKind;
  title: string;
  onDelete(c: MoneyCategory): void;
}) {
  const ids = useId();
  const all = (useMoneyCategories().data ?? []).filter((c) => c.kind === kind);
  const live = all.filter((c) => !c.archivedAt);
  const archived = all.filter((c) => c.archivedAt);
  const actions = useMoneyCategoryActions();
  const [name, setName] = useState('');

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      await actions.create.mutateAsync({ name: name.trim(), kind });
      setName('');
    } catch {
      // The toast told why.
    }
  };
  const move = (i: number, delta: -1 | 1) => {
    const order = live.map((c) => c.id);
    [order[i], order[i + delta]] = [order[i + delta]!, order[i]!];
    actions.reorder.mutate(order);
  };

  return (
    <section className="stack-sm" aria-labelledby={`${ids}-h`}>
      <h3 id={`${ids}-h`}>{title}</h3>
      <ul className="plain list" aria-label={`${title} categories`}>
        {live.map((c, i) => (
          <CategoryRow
            key={c.id}
            category={c}
            first={i === 0}
            last={i === live.length - 1}
            onMove={(d) => move(i, d)}
            onDelete={() => onDelete(c)}
          />
        ))}
      </ul>
      <form className="row" onSubmit={(e) => void add(e)} aria-label={`New ${kind} category`}>
        <input
          aria-label={`New ${kind} category name`}
          maxLength={60}
          placeholder="New category"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="secondary" disabled={!name.trim() || actions.create.isPending}>
          Add
        </button>
      </form>
      {archived.length > 0 && (
        <details className="archived">
          <summary>Archived ({archived.length})</summary>
          <ul className="plain list" aria-label={`Archived ${kind} categories`}>
            {archived.map((c) => (
              <li key={c.id} className="list-row">
                <span className="grow muted">{c.name}</span>
                <button
                  type="button"
                  className="secondary"
                  aria-label={`Restore ${c.name}`}
                  onClick={() => actions.restore.mutate(c.id)}
                >
                  Restore
                </button>
                <button
                  type="button"
                  className="secondary"
                  aria-label={`Delete ${c.name}`}
                  onClick={() => onDelete(c)}
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function CategoryRow({
  category: c,
  first,
  last,
  onMove,
  onDelete,
}: {
  category: MoneyCategory;
  first: boolean;
  last: boolean;
  onMove(delta: -1 | 1): void;
  onDelete(): void;
}) {
  const actions = useMoneyCategoryActions();
  const [editing, setEditing] = useState<string | null>(null);

  if (editing !== null)
    return (
      <li className="list-row editing">
        <form
          className="row grow"
          onSubmit={(e) => {
            e.preventDefault();
            if (!editing.trim()) return;
            void actions.rename.mutateAsync({ id: c.id, name: editing.trim() }).then(
              () => setEditing(null),
              () => {},
            );
          }}
        >
          <input
            aria-label={`New name for ${c.name}`}
            autoFocus
            maxLength={60}
            value={editing}
            onChange={(e) => setEditing(e.target.value)}
          />
          <button type="submit" disabled={!editing.trim()}>
            Save
          </button>
          <button type="button" className="secondary" onClick={() => setEditing(null)}>
            Cancel
          </button>
        </form>
      </li>
    );

  return (
    <li className="list-row">
      <span className="grow">{c.name}</span>
      <span className="row-actions">
        <button
          type="button"
          className="icon"
          disabled={first}
          aria-label={`Move ${c.name} up`}
          onClick={() => onMove(-1)}
        >
          ↑
        </button>
        <button
          type="button"
          className="icon"
          disabled={last}
          aria-label={`Move ${c.name} down`}
          onClick={() => onMove(1)}
        >
          ↓
        </button>
        <button
          type="button"
          className="secondary"
          aria-label={`Rename ${c.name}`}
          onClick={() => setEditing(c.name)}
        >
          Rename
        </button>
        <button
          type="button"
          className="secondary"
          aria-label={`Archive ${c.name}`}
          onClick={() => actions.archive.mutate(c.id)}
        >
          Archive
        </button>
        <button type="button" className="secondary" aria-label={`Delete ${c.name}`} onClick={onDelete}>
          Delete
        </button>
      </span>
    </li>
  );
}
