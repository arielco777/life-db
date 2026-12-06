import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { DutyChecklist } from './DutyChecklist';
import { DutyEditor } from './DutyEditor';
import { useDuties, useDutyDayActions, usePageChecks } from './hooks';
import { dutiesCount, WEEKDAY_NAMES } from './labels';
import { addDays } from '@/domain/services/dates';
import { cardOccurrence, CheckIndex, dutiesFor } from '@/domain/services/duties';
import type { Duty, Weekday } from '@/domain/types';
import { orderedWeekdays } from '@/features/habits/describe';
import { useFormatDate, useSettings, useToday } from '@/features/settings/hooks';
import { ConfirmDialog } from '@/ui/ConfirmDialog';
import { useToast } from '@/ui/Toast';

type Editing = { mode: 'new' } | { mode: 'edit'; weekday: Weekday } | null;

/**
 * The Duties page (tasks 21.1–21.5, DUTY-2, DUTY-5): one card per weekday that has duties,
 * in week order, showing today's, yesterday's (open for late checks) or the next occurrence.
 */
export function DutiesPage() {
  const { data: duties, isPending } = useDuties();
  const today = useToday();
  const { data: checks = [] } = usePageChecks(today);
  const weekStart = useSettings().week_start;
  const [editing, setEditing] = useState<Editing>(null);

  const byDay = new Map<Weekday, Duty[]>();
  for (const d of duties ?? []) byDay.set(d.weekday, [...(byDay.get(d.weekday) ?? []), d]);
  const days = orderedWeekdays(weekStart).filter((w) => byDay.has(w));
  const index = new CheckIndex(checks);

  return (
    <section className="stack">
      <div className="page-header">
        <h1 className="page-title">Duties</h1>
        {days.length > 0 && (
          <button type="button" onClick={() => setEditing({ mode: 'new' })}>
            + New duties
          </button>
        )}
      </div>
      {!isPending && days.length === 0 && (
        <div className="card empty">
          <p>
            Duties are the chores you’ve committed to on a given day of the week, like Saturday’s cleaning:
            the bathroom, the kitchen, the laundry. Each week starts fresh.
          </p>
          <button type="button" onClick={() => setEditing({ mode: 'new' })}>
            New duties
          </button>
        </div>
      )}
      {days.length > 0 && (
        <div className="duty-grid" style={{ '--duty-cards': days.length } as CSSProperties}>
          {days.map((w) => (
            <DutyCard
              key={w}
              weekday={w}
              duties={byDay.get(w)!}
              checks={index}
              onEdit={() => setEditing({ mode: 'edit', weekday: w })}
            />
          ))}
        </div>
      )}
      {editing && (
        <DutyEditor
          mode={editing.mode}
          weekday={editing.mode === 'edit' ? editing.weekday : undefined}
          duties={duties ?? []}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

function DutyCard({
  weekday,
  duties,
  checks,
  onEdit,
}: {
  weekday: Weekday;
  duties: Duty[];
  checks: CheckIndex;
  onEdit(): void;
}) {
  const ids = useId();
  const today = useToday();
  const formatDate = useFormatDate();
  const date = cardOccurrence(weekday, duties, today);
  const isToday = date === today;
  const isYesterday = date === addDays(today, -1);
  const counting = dutiesFor(duties, date);
  const done = counting.filter((d) => checks.get(d.id, date)).length;
  const name = WEEKDAY_NAMES[weekday];
  const when = isToday
    ? 'Today'
    : isYesterday
      ? 'Yesterday · late until tonight'
      : `Next: ${formatDate(date, false)}`;
  const state = isToday ? ' is-today' : isYesterday ? ' is-yesterday' : ' is-upcoming';

  return (
    <section className={`card duty-card${state}`} aria-labelledby={`${ids}-h`}>
      <div className="duty-day">
        <h2 id={`${ids}-h`} className="duty-weekday">
          {name}
        </h2>
        <p className="small duty-when">{when}</p>
        <p className="small muted duty-count" aria-label={`${done} of ${counting.length} done`}>
          {done} / {counting.length}
        </p>
        <CardMenu weekday={weekday} count={duties.length} onEdit={onEdit} />
      </div>
      <DutyChecklist duties={duties} checks={checks} date={date} today={today} label={`${name}’s duties`} />
    </section>
  );
}

/** The ⋯ menu of a card: Edit and Delete (DUTY-3, DUTY-4). */
function CardMenu({ weekday, count, onEdit }: { weekday: Weekday; count: number; onEdit(): void }) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const { remove } = useDutyDayActions();
  const toast = useToast();
  const name = WEEKDAY_NAMES[weekday];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div className="entry-menu duty-menu" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="icon"
        aria-label={`${name}: more actions`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(!open)}
      >
        ⋯
      </button>
      {open && (
        <div
          id={panelId}
          role="group"
          aria-label={`${name} actions`}
          className="popover duty-popover"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setOpen(false);
              buttonRef.current?.focus();
            }
          }}
        >
          <button
            type="button"
            className="ghost"
            onClick={() => {
              setOpen(false);
              onEdit();
            }}
          >
            Edit
          </button>
          <button
            type="button"
            className="ghost danger-text"
            onClick={() => {
              setOpen(false);
              setConfirming(true);
            }}
          >
            Delete
          </button>
        </div>
      )}
      {confirming && (
        <ConfirmDialog
          title={`Delete ${name}’s ${dutiesCount(count)} and their history?`}
          confirmLabel="Delete"
          danger
          busy={remove.isPending}
          onCancel={() => setConfirming(false)}
          onConfirm={() =>
            remove.mutate(weekday, {
              onSuccess: () => setConfirming(false),
              onError: (e) => toast.error(e),
            })
          }
        >
          <p>The duties and the record of when they were done are deleted. This can’t be undone.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
