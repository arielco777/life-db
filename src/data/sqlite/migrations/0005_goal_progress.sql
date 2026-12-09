-- Goal progress history (V2.2 design §2.1, GOAL-8): a numeric or manual goal's amount each
-- day it changed. One row per goal, mode and logical date; a later change that day updates it.
-- Existing goals get their first point from backfillGoalProgress (design §2.2), not here:
-- natural IDs are UUID v5, which SQL can't compute.

CREATE TABLE goal_progress (
  id          TEXT PRIMARY KEY,                -- naturalId('goal_progress', goal_id, mode, date)
  goal_id     TEXT NOT NULL REFERENCES goals(id),
  mode        TEXT NOT NULL CHECK (mode IN ('numeric','manual')),
  date        TEXT NOT NULL,                   -- logical date of the change (SET-4)
  value       REAL NOT NULL,                   -- numeric: current value; manual: 0–100
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE UNIQUE INDEX ux_goal_progress ON goal_progress(goal_id, mode, date);
