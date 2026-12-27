import type { Goal } from '../types';
import { dayGoals } from './dayGoals';

let n = 0;
const goal = (over: Partial<Goal> = {}): Goal => ({
  id: `g${++n}`,
  title: `Goal ${n}`,
  priority: 'medium',
  status: 'active',
  progressMode: 'milestones',
  sortOrder: n,
  milestones: [],
  accountIds: [],
  habitIds: ['h1'],
  months: [],
  tagIds: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const habits = [{ id: 'h1' }, { id: 'h2' }, { id: 'h3' }];

describe('dayGoals (DAY-6)', () => {
  it('keeps active goals with a linked habit on the day, with those habits in the goal’s order', () => {
    const linked = goal({ title: 'Linked', habitIds: ['h3', 'gone', 'h1'] });
    const result = dayGoals(
      [
        linked,
        goal({ title: 'Paused', status: 'paused' }),
        goal({ title: 'Completed', status: 'completed' }),
        goal({ title: 'Other habits', habitIds: ['h9'] }),
        goal({ title: 'None', habitIds: [] }),
      ],
      habits,
      '2026-08',
    );
    expect(result).toEqual([{ goal: linked, habitIds: ['h3', 'h1'] }]);
  });

  it('orders month goals first, then priority high to low, then the goals’ own order', () => {
    const goals = [
      goal({ title: 'low 1', priority: 'low', sortOrder: 1 }),
      goal({ title: 'medium 2', sortOrder: 2 }),
      goal({ title: 'high 3', priority: 'high', sortOrder: 3 }),
      goal({ title: 'month low 4', priority: 'low', sortOrder: 4, months: ['2026-08'] }),
      goal({ title: 'other month high 5', priority: 'high', sortOrder: 5, months: ['2026-07'] }),
      goal({ title: 'medium 0', sortOrder: 0 }),
      goal({ title: 'month high 6', priority: 'high', sortOrder: 6, months: ['2026-08', '2026-09'] }),
    ];
    expect(dayGoals(goals, habits, '2026-08').map((x) => x.goal.title)).toEqual([
      'month high 6',
      'month low 4',
      'high 3',
      'other month high 5',
      'medium 0',
      'medium 2',
      'low 1',
    ]);
  });
});
