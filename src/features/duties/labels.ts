import type { Weekday } from '@/domain/types';

export const WEEKDAY_NAMES: Record<Weekday, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

/** "1 duty", "5 duties". */
export const dutiesCount = (n: number) => `${n} ${n === 1 ? 'duty' : 'duties'}`;
