-- Duties (V1.6, design §2.1): things to do on a given weekday, every week. A duty day is
-- "the weekday's live duties", so there is never more than one per weekday (DUTY-1).

CREATE TABLE duties (
  id          TEXT PRIMARY KEY,                -- UUID v7, newId()
  weekday     TEXT NOT NULL CHECK (weekday IN ('mon','tue','wed','thu','fri','sat','sun')),
  title       TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  counts_from TEXT NOT NULL,                   -- logical date it was created or last moved (DUTY-9)
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX ix_duties_weekday ON duties(weekday, sort_order) WHERE deleted_at IS NULL;

CREATE TABLE duty_checks (
  id          TEXT PRIMARY KEY,                -- naturalId('duty_check', duty_id, date)
  duty_id     TEXT NOT NULL REFERENCES duties(id),
  date        TEXT NOT NULL,                   -- the occurrence
  checked_on  TEXT NOT NULL,                   -- logical date of the check: date (on time) or date + 1 (late)
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE UNIQUE INDEX ux_duty_checks ON duty_checks(duty_id, date);
CREATE INDEX ix_duty_checks_date ON duty_checks(date, duty_id);
