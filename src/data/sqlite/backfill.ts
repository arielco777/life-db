import type { SqlDriver } from '../driver';
import { naturalId } from '@/domain/ids';
import { nowUtc, systemClock, type Clock } from '@/domain/services/clock';

/**
 * GOAL-8 upgrade (V2.2 design §2.2): each live numeric or manual goal with an amount and
 * no live history gets one point, its amount dated the day it was last changed. Natural IDs
 * are UUID v5, which a SQL migration can't compute, so this runs after `migrate()` on every
 * start. It is idempotent: a goal with a point is skipped, so a second run does nothing and
 * an interrupted one is finished. Returns how many points it added.
 */
export async function backfillGoalProgress(driver: SqlDriver, clock: Clock = systemClock): Promise<number> {
  const goals = await driver.query<{ id: string; mode: 'numeric' | 'manual'; value: number; day: string }>(
    `SELECT g.id, g.progress_mode AS mode,
            CASE g.progress_mode WHEN 'numeric' THEN g.progress_current ELSE g.progress_manual END AS value,
            substr(g.updated_at, 1, 10) AS day
     FROM goals g
     WHERE g.deleted_at IS NULL
       AND ((g.progress_mode = 'numeric' AND g.progress_current IS NOT NULL)
         OR (g.progress_mode = 'manual' AND g.progress_manual IS NOT NULL))
       AND NOT EXISTS (SELECT 1 FROM goal_progress p WHERE p.goal_id = g.id AND p.deleted_at IS NULL)`,
  );
  if (goals.length === 0) return 0;
  const now = nowUtc(clock);
  await driver.transaction(
    goals.map((g) => ({
      sql: `INSERT INTO goal_progress (id, goal_id, mode, date, value, created_at, updated_at, deleted_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
            ON CONFLICT(id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at,
              deleted_at = NULL`,
      params: [naturalId('goal_progress', g.id, g.mode, g.day), g.id, g.mode, g.day, g.value, now, now],
    })),
  );
  return goals.length;
}
