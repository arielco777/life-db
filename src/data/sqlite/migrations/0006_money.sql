-- Money (V1.3.0, design §2.1). One currency ($). Amounts are whole cents (NFR-39).

CREATE TABLE accounts (
  id                    TEXT PRIMARY KEY,          -- UUID v7, newId()
  name                  TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  kind                  TEXT NOT NULL CHECK (kind IN ('cash','checking','savings','credit_card')),
  opening_balance_cents INTEGER NOT NULL,          -- signed; a credit card's debt is negative
  opening_date          TEXT NOT NULL,             -- logical date the balance applies from
  note                  TEXT,
  sort_order            INTEGER NOT NULL DEFAULT 0,
  archived_at           TEXT,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  deleted_at            TEXT
);
CREATE UNIQUE INDEX ux_accounts_name ON accounts(name COLLATE NOCASE) WHERE deleted_at IS NULL;

CREATE TABLE money_categories (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  kind        TEXT NOT NULL CHECK (kind IN ('expense','income')),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_default  INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  archived_at TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE UNIQUE INDEX ux_money_categories_name ON money_categories(kind, name COLLATE NOCASE)
  WHERE deleted_at IS NULL;

CREATE TABLE recurring_items (
  id            TEXT PRIMARY KEY,                  -- UUID v7, newId()
  name          TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  type          TEXT NOT NULL CHECK (type IN ('expense','income')),
  amount_cents  INTEGER NOT NULL CHECK (amount_cents BETWEEN 1 AND 99999999999),  -- usual amount
  account_id    TEXT NOT NULL REFERENCES accounts(id),
  category_id   TEXT REFERENCES money_categories(id),
  frequency     TEXT NOT NULL CHECK (frequency IN ('weekly','monthly','yearly')),
  first_date    TEXT NOT NULL,                     -- anchor: occurrence 0
  next_due      TEXT NOT NULL,                     -- the oldest occurrence not yet recorded or skipped
  note          TEXT,
  stopped_at    TEXT,                              -- MNY-16 Stop; NULL = live
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT
);
CREATE INDEX ix_recurring_due ON recurring_items(next_due)
  WHERE deleted_at IS NULL AND stopped_at IS NULL;

CREATE TABLE transactions (
  id            TEXT PRIMARY KEY,                  -- UUID v7, newId()
  type          TEXT NOT NULL CHECK (type IN ('expense','income','transfer')),
  amount_cents  INTEGER NOT NULL CHECK (amount_cents BETWEEN 1 AND 99999999999),
  date          TEXT NOT NULL,                     -- logical date (SET-4), never after today
  account_id    TEXT NOT NULL REFERENCES accounts(id),   -- expense/income: the account; transfer: from
  to_account_id TEXT REFERENCES accounts(id),            -- transfer only
  category_id   TEXT REFERENCES money_categories(id),    -- expense/income only; NULL = Uncategorized
  recurring_id  TEXT REFERENCES recurring_items(id),     -- expense/income only; MNY-18 (kept if the item is deleted)
  description   TEXT CHECK (description IS NULL OR length(description) <= 200),
  note          TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT,
  CHECK ((type = 'transfer') = (to_account_id IS NOT NULL)),
  CHECK (to_account_id IS NULL OR to_account_id <> account_id),
  CHECK (type <> 'transfer' OR (category_id IS NULL AND recurring_id IS NULL))
);
CREATE INDEX ix_transactions_date ON transactions(date DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX ix_transactions_account ON transactions(account_id, date) WHERE deleted_at IS NULL;
CREATE INDEX ix_transactions_to_account ON transactions(to_account_id, date)
  WHERE deleted_at IS NULL AND to_account_id IS NOT NULL;
CREATE INDEX ix_transactions_category ON transactions(category_id, date) WHERE deleted_at IS NULL;
CREATE INDEX ix_transactions_recurring ON transactions(recurring_id, date)
  WHERE deleted_at IS NULL AND recurring_id IS NOT NULL;

-- Default spending categories (MNY-10) with fixed IDs shared by every install (FC-5).
-- IDs must match DEFAULT_MONEY_CATEGORY_IDS in src/domain/ids.ts.
INSERT INTO money_categories (id, name, kind, sort_order, is_default, created_at, updated_at) VALUES
  ('0190a6e0-0000-7000-8001-000000000001', 'Groceries', 'expense', 1, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('0190a6e0-0000-7000-8001-000000000002', 'Dining out', 'expense', 2, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('0190a6e0-0000-7000-8001-000000000003', 'Housing', 'expense', 3, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('0190a6e0-0000-7000-8001-000000000004', 'Utilities', 'expense', 4, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('0190a6e0-0000-7000-8001-000000000005', 'Transport', 'expense', 5, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('0190a6e0-0000-7000-8001-000000000006', 'Health', 'expense', 6, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('0190a6e0-0000-7000-8001-000000000007', 'Shopping', 'expense', 7, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('0190a6e0-0000-7000-8001-000000000008', 'Entertainment', 'expense', 8, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('0190a6e0-0000-7000-8001-000000000009', 'Travel', 'expense', 9, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('0190a6e0-0000-7000-8001-000000000010', 'Gifts', 'expense', 10, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('0190a6e0-0000-7000-8001-000000000011', 'Other', 'expense', 11, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('0190a6e0-0000-7000-8001-000000000012', 'Salary', 'income', 12, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('0190a6e0-0000-7000-8001-000000000013', 'Other income', 'income', 13, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
