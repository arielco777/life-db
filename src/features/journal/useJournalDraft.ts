import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { journalSaved } from './hooks';
import { onAppClose } from '@/app/closeGuard';
import { useRepositories } from '@/app/RepositoryProvider';
import type { ISODate, JournalEntry, UUID } from '@/domain/types';
import { aiKeys } from '@/features/ask/keys';
import { useToast } from '@/ui/Toast';

/** What the editor edits. Title is '' rather than undefined so inputs stay controlled. */
export interface JournalDraft {
  entryDate: ISODate;
  title: string;
  body: string;
  categoryId?: UUID;
  tagIds: UUID[];
}

/**
 * idle: nothing to say (a new, still-empty entry, or untouched) · dirty: changes waiting
 * for the debounce · saving · saved · error: the last save failed; the next change or a
 * retry tries again.
 */
export type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

/** Typing pauses this long before a save (JRN-4, design §6.5). */
export const AUTOSAVE_MS = 800;

export const draftOf = (e: JournalEntry): JournalDraft => ({
  entryDate: e.entryDate,
  title: e.title ?? '',
  body: e.body,
  categoryId: e.categoryId,
  tagIds: e.tagIds,
});

const isBlank = (d: JournalDraft) => !d.title.trim() && !d.body.trim();
const sameTags = (a: UUID[], b: UUID[]) => a.length === b.length && a.every((t, i) => t === b[i]);
const same = (a: JournalDraft, b: JournalDraft) =>
  a.entryDate === b.entryDate &&
  a.title === b.title &&
  a.body === b.body &&
  a.categoryId === b.categoryId &&
  sameTags(a.tagIds, b.tagIds);

interface Options {
  /** The entry being edited; undefined for a new one. Read once, on mount. */
  entry?: JournalEntry;
  /** Entry date of a new entry. */
  defaultDate: ISODate;
  /** Called once, after a new entry's first save creates it. */
  onCreated?(entry: JournalEntry): void;
}

/**
 * Local draft of a journal entry with autosave (JRN-4): text changes save after
 * `AUTOSAVE_MS` of quiet, other changes (date, category, tags) save at once, and
 * `flush()` saves now: on blur, when the editor unmounts, and before the app closes.
 * Saves run one at a time, each sending the latest draft. A new entry is created by its
 * first save that has a title or some text, so opening "New entry" and leaving leaves
 * nothing behind.
 *
 * Keep from companion (AI-15) isn't part of the draft: `setKeep` saves it at once through
 * `setKeepFromAi`, before any waiting text, because it also clears the entry's excerpts from
 * saved chats. On a new entry it's saved right after the entry is created.
 */
export function useJournalDraft({ entry, defaultDate, onCreated }: Options) {
  const { journal } = useRepositories();
  const qc = useQueryClient();
  const toast = useToast();
  const initial = (): JournalDraft =>
    entry ? draftOf(entry) : { entryDate: defaultDate, title: '', body: '', tagIds: [] };
  const [draft, setDraft] = useState(initial);
  const [saved, setSaved] = useState(entry);
  const [keep, setKeepState] = useState(entry?.keepFromAi ?? false);
  const [status, setStatus] = useState<SaveStatus>('idle');

  const latest = useRef(draft);
  const lastSaved = useRef(draft);
  const latestKeep = useRef(keep);
  const savedKeep = useRef(keep);
  const id = useRef(entry?.id);
  const stopped = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Saves run in order, one at a time. */
  const chain = useRef<Promise<void>>(Promise.resolve());
  const onCreatedRef = useRef(onCreated);
  useLayoutEffect(() => {
    onCreatedRef.current = onCreated;
  });

  const engine = useMemo(() => {
    const saveKeep = async (entryId: UUID) => {
      const on = latestKeep.current;
      if (on === savedKeep.current) return;
      await journal.setKeepFromAi(entryId, on);
      savedKeep.current = on;
      setSaved((e) => e && { ...e, keepFromAi: on });
      const e = await journal.get(entryId);
      if (e) void journalSaved(qc, e);
      void qc.invalidateQueries({ queryKey: aiKeys.chats });
    };

    const isSaved = (d: JournalDraft) =>
      same(d, lastSaved.current) && latestKeep.current === savedKeep.current;

    const save = async () => {
      const d = latest.current;
      if (stopped.current || isSaved(d) || (!id.current && isBlank(d))) return;
      setStatus('saving');
      try {
        if (id.current) await saveKeep(id.current);
        if (same(d, lastSaved.current)) {
          setStatus(isSaved(latest.current) ? 'saved' : 'dirty');
          return;
        }
        const tagsChanged = !sameTags(d.tagIds, lastSaved.current.tagIds);
        const fields = { entryDate: d.entryDate, body: d.body, tagIds: d.tagIds };
        const created = !id.current;
        const e = id.current
          ? await journal.update(id.current, {
              ...fields,
              title: d.title.trim() || null,
              categoryId: d.categoryId ?? null,
            })
          : await journal.create({ ...fields, title: d.title.trim() || undefined, categoryId: d.categoryId });
        id.current = e.id;
        lastSaved.current = d;
        setSaved(e);
        void journalSaved(qc, e, tagsChanged);
        if (created) {
          onCreatedRef.current?.(e);
          await saveKeep(e.id);
        }
        setStatus(isSaved(latest.current) ? 'saved' : 'dirty');
      } catch (err) {
        setStatus('error');
        toast.error(err);
      }
    };

    return {
      isSaved,
      /** Saves pending changes now; resolves when this and earlier saves are done. */
      flush(): Promise<void> {
        clearTimeout(timer.current);
        chain.current = chain.current.then(save);
        return chain.current;
      },
      /** Stops all saving (before a delete); resolves once an in-flight save is done. */
      stop(): Promise<void> {
        stopped.current = true;
        clearTimeout(timer.current);
        return chain.current;
      },
    };
  }, [journal, qc, toast]);

  /** Applies a change. Text waits for a pause in typing; anything else saves at once. */
  const change = (patch: Partial<JournalDraft>, { now = false } = {}) => {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setDraft(next);
    setStatus(!id.current && isBlank(next) ? 'idle' : 'dirty');
    clearTimeout(timer.current);
    if (now) void engine.flush();
    else timer.current = setTimeout(() => void engine.flush(), AUTOSAVE_MS);
  };

  /** Keep from companion (AI-15). */
  const setKeep = (on: boolean) => {
    latestKeep.current = on;
    setKeepState(on);
    setStatus(!id.current && isBlank(latest.current) ? 'idle' : 'dirty');
    void engine.flush();
  };

  // Nothing typed is lost: save when the editor goes away, and before the app closes or locks.
  // Before closing or locking, report whether the draft is now saved (SAVE-1).
  useEffect(() => {
    const off = onAppClose(async () => {
      await engine.flush();
      const d = latest.current;
      return stopped.current || engine.isSaved(d) || (!id.current && isBlank(d));
    });
    return () => {
      off();
      void engine.flush();
    };
  }, [engine]);

  return { draft, change, keep, setKeep, saved, status, flush: engine.flush, stop: engine.stop };
}
