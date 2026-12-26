import { useEffect, useState } from 'react';
import { valuesByHabit, type ValuesByDate } from '@/domain/services/targets';
import { assembleTimeline, habitPart, type HabitPart, type TimelineItem } from '@/domain/services/timeline';
import type { Goal, Habit, HabitEntry, ISODate, LifeEvent } from '@/domain/types';
import { useCategories } from '@/features/categories/hooks';
import { useEvents } from '@/features/events/hooks';
import { useGoals } from '@/features/goals/hooks';
import { useEntries } from '@/features/habits/entryHooks';
import { useHabits } from '@/features/habits/hooks';
import { useSettings, useToday } from '@/features/settings/hooks';

/** How long one slice of the computation may run before the page gets a turn (a frame). */
const SLICE_MS = 16;
const EMPTY: ValuesByDate = new Map();

interface Input {
  habits: Habit[];
  goals: Goal[];
  events: LifeEvent[];
  entries: HabitEntry[];
}

/**
 * The timeline's data (TIME-9, design §3.3): habits (archived included), goals with their
 * milestones, events, categories, and one entries query over every habit's lifetime (the same
 * range as *All time* analytics, so they share the cache). The items are computed a habit at a
 * time in slices of about a frame, so the page stays responsive (NFR-35).
 */
export function useTimeline() {
  const today = useToday();
  const { week_start, day_start_hour } = useSettings();
  const habits = useHabits();
  const goals = useGoals();
  const events = useEvents();
  const categories = useCategories();
  // All time starts at the first start date of any habit, archived ones included (ANL-6).
  const earliest = habits.data?.reduce<ISODate>((min, h) => (h.startDate < min ? h.startDate : min), today);
  const entries = useEntries({ from: earliest ?? today, to: today });
  // Habits load first; the entries query starts with the right range only once they're in.
  const entriesReady = !!habits.data && !entries.isPending;

  const input: Input | null =
    habits.data && goals.data && events.data && entries.data && entriesReady
      ? { habits: habits.data, goals: goals.data, events: events.data, entries: entries.data }
      : null;
  const items = useComputedItems(input, today, week_start, day_start_hour);

  return {
    items,
    habits: habits.data,
    categories: categories.data,
    error: habits.error ?? goals.error ?? events.error ?? entries.error ?? categories.error,
  };
}

/** The items for these inputs, computed in slices; null until they're ready. */
function useComputedItems(
  input: Input | null,
  today: ISODate,
  weekStart: 'mon' | 'sun',
  dayStartHour: number,
): TimelineItem[] | null {
  const habits = input?.habits;
  const goals = input?.goals;
  const events = input?.events;
  const entries = input?.entries;
  const [done, setDone] = useState<{ key: readonly unknown[]; items: TimelineItem[] } | null>(null);
  const key = [habits, goals, events, entries, today, weekStart, dayStartHour] as const;

  useEffect(() => {
    if (!habits || !goals || !events || !entries) return;
    const opts = { weekStart, dayStartHour };
    const byHabit = valuesByHabit(entries);
    const parts: HabitPart[] = [];
    let next = 0;
    let timer: ReturnType<typeof setTimeout>;
    const run = () => {
      const started = performance.now();
      while (next < habits.length) {
        const h = habits[next++]!;
        parts.push(habitPart(h, byHabit.get(h.id) ?? EMPTY, today, opts));
        if (performance.now() - started > SLICE_MS && next < habits.length) {
          timer = setTimeout(run, 0);
          return;
        }
      }
      setDone({
        key: [habits, goals, events, entries, today, weekStart, dayStartHour],
        items: assembleTimeline({ habits, goals, events }, parts, today, opts),
      });
    };
    timer = setTimeout(run, 0);
    return () => clearTimeout(timer);
  }, [habits, goals, events, entries, today, weekStart, dayStartHour]);

  return done && done.key.every((k, i) => k === key[i]) ? done.items : null;
}
