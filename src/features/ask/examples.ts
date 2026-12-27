import type { Account, Goal, Habit } from '@/domain/types';

/** How many example questions an empty chat shows (design §5.1). */
const MAX_EXAMPLES = 4;

/**
 * Example questions this user's data can answer, one per question type, the most telling
 * first. The last two need nothing in particular, so there's always something to try.
 */
export function exampleQuestions({
  habits,
  goals,
  accounts,
  journal,
}: {
  habits: readonly Pick<Habit, 'name' | 'type' | 'archivedAt'>[];
  goals: readonly Pick<Goal, 'status'>[];
  accounts: readonly Pick<Account, 'id'>[];
  /** The companion may read the journal. */
  journal: boolean;
}): string[] {
  const active = habits.filter((h) => !h.archivedAt);
  const habit = active.find((h) => h.type !== 'boolean') ?? active[0];
  const rating = active.find((h) => h.type === 'rating');
  return [
    habit && `How has ${habit.name} been going?`,
    accounts.length > 0 && 'Where did my money go last month?',
    goals.some((g) => g.status === 'active') && 'Am I on track with my goals?',
    rating && active.length > 1 && `What makes ${rating.name} better?`,
    journal && 'What did I write about last month?',
    'What changed in my life this year?',
    'What did I do last weekend?',
  ]
    .filter((q) => typeof q === 'string')
    .slice(0, MAX_EXAMPLES);
}
