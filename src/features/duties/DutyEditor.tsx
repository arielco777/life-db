import { useEffect, useId, useRef, useState } from 'react';
import { useDutyDayActions } from './hooks';
import { dutiesCount, WEEKDAY_NAMES } from './labels';
import { MAX_DUTIES_PER_DAY } from '@/domain/schemas';
import { weekdayOf } from '@/domain/services/dates';
import type { Duty, UUID, Weekday } from '@/domain/types';
import { orderedWeekdays } from '@/features/habits/describe';
import { useSettings, useToday } from '@/features/settings/hooks';
import { ConfirmDialog } from '@/ui/ConfirmDialog';
import { Modal } from '@/ui/Modal';

interface Row {
  key: string;
  /** Set for a duty that already exists. */
  id?: UUID;
  title: string;
}

/** One question to answer before saving (DUTY-3, DUTY-4). */
type Confirmation =
  | { kind: 'delete-all'; count: number }
  | { kind: 'remove'; removed: Duty[] }
  | { kind: 'merge'; into: number; moving: number };

let rowSeq = 0;
const newRow = (title = '', id?: UUID): Row => ({ key: `r${++rowSeq}`, id, title });

/**
 * Creating and editing a duty day (task 21.4, DUTY-1, DUTY-3, DUTY-4). In "new" mode,
 * picking a weekday that already has duties loads them: there is one card per weekday.
 * In "edit" mode, picking another weekday moves the day there.
 */
export function DutyEditor({
  mode,
  weekday: editingDay,
  duties,
  onClose,
}: {
  mode: 'new' | 'edit';
  weekday?: Weekday;
  duties: Duty[];
  onClose(): void;
}) {
  const ids = useId();
  const today = useToday();
  const weekStart = useSettings().week_start;
  const { save, move, remove } = useDutyDayActions();
  const dayOf = (w: Weekday) => duties.filter((d) => d.weekday === w);

  const firstDay = (): Weekday => {
    if (editingDay) return editingDay;
    const own = weekdayOf(today);
    if (dayOf(own).length === 0) return own;
    return orderedWeekdays(weekStart).find((w) => dayOf(w).length === 0) ?? own;
  };
  const rowsFor = (w: Weekday, typed: Row[] = []): Row[] => {
    const existing = dayOf(w).map((d) => newRow(d.title, d.id));
    const extra = typed.filter((r) => !r.id && r.title.trim());
    const rows = [...existing, ...extra];
    return rows.length ? rows : [newRow()];
  };

  const [weekday, setWeekday] = useState<Weekday>(firstDay);
  // The weekday whose existing duties the rows hold ("new" mode loads one when picked).
  const [source, setSource] = useState<Weekday | null>(() =>
    mode === 'edit' || dayOf(firstDay()).length ? firstDay() : null,
  );
  const [rows, setRows] = useState<Row[]>(() => rowsFor(firstDay()));
  const [queue, setQueue] = useState<Confirmation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const inputs = useRef(new Map<string, HTMLInputElement>());

  useEffect(() => {
    if (focusKey) inputs.current.get(focusKey)?.focus();
  }, [focusKey]);

  const isMove = mode === 'edit' && weekday !== editingDay;
  const items = rows.filter((r) => r.title.trim()).map((r) => ({ id: r.id, title: r.title }));
  const sourceDuties = source ? dayOf(source) : [];
  const removed = sourceDuties.filter((d) => !items.some((i) => i.id === d.id));
  const target = isMove ? dayOf(weekday) : [];
  const tooMany = items.length + target.length > MAX_DUTIES_PER_DAY;
  const busy = save.isPending || move.isPending || remove.isPending;

  const pickWeekday = (w: Weekday) => {
    setWeekday(w);
    if (mode === 'new') {
      // DUTY-1: a weekday with duties opens for editing, keeping anything new typed so far.
      setRows(rowsFor(w, rows));
      setSource(dayOf(w).length ? w : null);
    }
  };

  const execute = async () => {
    setError(null);
    try {
      if (items.length === 0) {
        if (source) await remove.mutateAsync(source);
      } else if (isMove) {
        await move.mutateAsync({ from: editingDay!, to: weekday });
        // The moved duties now follow the target day's own; save the edited list after them.
        await save.mutateAsync({
          weekday,
          items: [...target.map((d) => ({ id: d.id, title: d.title })), ...items],
        });
      } else {
        await save.mutateAsync({ weekday, items });
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const submit = () => {
    if (tooMany) return;
    const questions: Confirmation[] = [];
    if (items.length === 0) {
      if (!source) return onClose();
      questions.push({ kind: 'delete-all', count: sourceDuties.length });
    } else {
      if (removed.length) questions.push({ kind: 'remove', removed });
      if (isMove && target.length)
        questions.push({ kind: 'merge', into: target.length, moving: items.length });
    }
    if (questions.length) setQueue(questions);
    else void execute();
  };

  const answer = (yes: boolean) => {
    if (!yes) return setQueue([]);
    const [, ...rest] = queue;
    setQueue(rest);
    if (rest.length === 0) void execute();
  };

  const update = (key: string, title: string) =>
    setRows(rows.map((r) => (r.key === key ? { ...r, title } : r)));
  const addAfter = (index: number, titles: string[] = ['']) => {
    const added = titles.map((t) => newRow(t));
    setRows([...rows.slice(0, index + 1), ...added, ...rows.slice(index + 1)]);
    setFocusKey(added.at(-1)!.key);
  };

  const dayName = WEEKDAY_NAMES[weekday];
  const title = mode === 'new' ? 'New duties' : `Edit ${WEEKDAY_NAMES[editingDay!]}`;
  const question = queue[0];

  return (
    <Modal title={title} stepKey="editor" onClose={busy || question ? undefined : onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="dialog-body stack-sm">
          <div className="field">
            <label htmlFor={`${ids}-day`}>Day</label>
            <select
              id={`${ids}-day`}
              value={weekday}
              onChange={(e) => pickWeekday(e.target.value as Weekday)}
            >
              {orderedWeekdays(weekStart).map((w) => (
                <option key={w} value={w}>
                  {WEEKDAY_NAMES[w]}
                  {w !== editingDay && dayOf(w).length ? ` (${dutiesCount(dayOf(w).length)})` : ''}
                </option>
              ))}
            </select>
          </div>
          {mode === 'new' && source && (
            <p className="small" role="status">
              {WEEKDAY_NAMES[source]} already has duties. You’re editing it.
            </p>
          )}
          {isMove && (
            <p className="small" role="status">
              Moves these duties to {dayName}
              {target.length ? `, after its ${dutiesCount(target.length)}` : ''}. They start fresh there.
            </p>
          )}
          <fieldset className="field">
            <legend>Duties</legend>
            <ol className="plain duty-rows">
              {rows.map((r, i) => (
                <li key={r.key} className="row duty-row">
                  <input
                    ref={(el) => {
                      if (el) inputs.current.set(r.key, el);
                      else inputs.current.delete(r.key);
                    }}
                    aria-label={`Duty ${i + 1}`}
                    className="grow"
                    maxLength={200}
                    value={r.title}
                    placeholder={i === 0 ? 'e.g. Clean the bathroom' : undefined}
                    onChange={(e) => update(r.key, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return;
                      e.preventDefault();
                      if (i === rows.length - 1) addAfter(i);
                      else setFocusKey(rows[i + 1]!.key);
                    }}
                    onPaste={(e) => {
                      // A pasted list becomes one row per line.
                      const text = e.clipboardData.getData('text');
                      if (!text.includes('\n')) return;
                      e.preventDefault();
                      const [first, ...more] = text
                        .split(/\r?\n/)
                        .map((l) => l.replace(/^\s*[-*•]\s*/, '').trim())
                        .filter(Boolean);
                      if (first === undefined) return;
                      const merged = rows.map((x) =>
                        x.key === r.key ? { ...x, title: (x.title + first).trim() } : x,
                      );
                      const added = more.map((t) => newRow(t));
                      setRows([...merged.slice(0, i + 1), ...added, ...merged.slice(i + 1)]);
                      if (added.length) setFocusKey(added.at(-1)!.key);
                    }}
                  />
                  <button
                    type="button"
                    className="icon"
                    aria-label={`Remove ${r.title.trim() || `duty ${i + 1}`}`}
                    onClick={() => {
                      const next = rows.filter((x) => x.key !== r.key);
                      setRows(next.length ? next : [newRow()]);
                    }}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ol>
            <div className="row">
              <button type="button" className="secondary" onClick={() => addAfter(rows.length - 1)}>
                + Add a duty
              </button>
            </div>
            <p className="small muted">Enter adds the next one. You can paste a list, one duty per line.</p>
          </fieldset>
          {tooMany && (
            <p className="error" role="alert">
              A day can hold at most {MAX_DUTIES_PER_DAY} duties.
            </p>
          )}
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
          <button type="submit" disabled={busy || tooMany || (items.length === 0 && !source)}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
      {question?.kind === 'delete-all' && (
        <ConfirmDialog
          title={`Delete ${WEEKDAY_NAMES[source!]}’s ${dutiesCount(question.count)} and their history?`}
          confirmLabel="Delete"
          danger
          onCancel={() => answer(false)}
          onConfirm={() => answer(true)}
        >
          <p>There are no duties left in the list, so the day is deleted. This can’t be undone.</p>
        </ConfirmDialog>
      )}
      {question?.kind === 'remove' && (
        <ConfirmDialog
          title={`Remove ${dutiesCount(question.removed.length)}?`}
          confirmLabel="Remove"
          danger
          onCancel={() => answer(false)}
          onConfirm={() => answer(true)}
        >
          <ul>
            {question.removed.map((d) => (
              <li key={d.id}>{d.title}</li>
            ))}
          </ul>
          <p>Their history is deleted with them. This can’t be undone.</p>
        </ConfirmDialog>
      )}
      {question?.kind === 'merge' && (
        <ConfirmDialog
          title={`${dayName} already has ${dutiesCount(question.into)}. Add these ${question.moving} to it?`}
          confirmLabel="Add them"
          onCancel={() => answer(false)}
          onConfirm={() => answer(true)}
        />
      )}
    </Modal>
  );
}
