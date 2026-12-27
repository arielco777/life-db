-- migrate: foreign-keys-off
-- Savings, debt and net worth (V1.3.2, design §2.1). accounts, recurring_items and transactions are rebuilt,
-- because SQLite can't change a CHECK constraint; the runner turns foreign keys off around the
-- transaction and checks every reference before it commits (NFR-47).

-- accounts: loan and mortgage kinds; APR and monthly payment on debts (DEBT-1, DEBT-2).
CREATE TABLE accounts_new (
  id                    TEXT PRIMARY KEY,          -- UUID v7, newId()
  name                  TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  kind                  TEXT NOT NULL CHECK (kind IN ('cash','checking','savings','credit_card','loan','mortgage')),
  opening_balance_cents INTEGER NOT NULL,          -- signed; a debt's amount owed is negative
  opening_date          TEXT NOT NULL,             -- logical date the balance applies from
  note                  TEXT,
  sort_order            INTEGER NOT NULL DEFAULT 0,
  archived_at           TEXT,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  deleted_at            TEXT,
  apr_bps               INTEGER CHECK (apr_bps IS NULL OR apr_bps BETWEEN 0 AND 9999),   -- 23.99% = 2399
  monthly_payment_cents INTEGER CHECK (monthly_payment_cents IS NULL OR monthly_payment_cents BETWEEN 1 AND 99999999999),
  CHECK (kind IN ('credit_card','loan','mortgage') OR (apr_bps IS NULL AND monthly_payment_cents IS NULL))
);
INSERT INTO accounts_new (id, name, kind, opening_balance_cents, opening_date, note, sort_order, archived_at,
                          created_at, updated_at, deleted_at)
  SELECT id, name, kind, opening_balance_cents, opening_date, note, sort_order, archived_at,
         created_at, updated_at, deleted_at
  FROM accounts;
DROP TABLE accounts;
ALTER TABLE accounts_new RENAME TO accounts;
CREATE UNIQUE INDEX ux_accounts_name ON accounts(name COLLATE NOCASE) WHERE deleted_at IS NULL;

-- recurring_items: transfers (MNY-20).
CREATE TABLE recurring_items_new (
  id            TEXT PRIMARY KEY,                  -- UUID v7, newId()
  name          TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  type          TEXT NOT NULL CHECK (type IN ('expense','income','transfer')),
  amount_cents  INTEGER NOT NULL CHECK (amount_cents BETWEEN 1 AND 99999999999),  -- usual amount
  account_id    TEXT NOT NULL REFERENCES accounts(id),   -- a transfer's from account
  category_id   TEXT REFERENCES money_categories(id),
  frequency     TEXT NOT NULL CHECK (frequency IN ('weekly','monthly','yearly')),
  first_date    TEXT NOT NULL,                     -- anchor: occurrence 0
  next_due      TEXT NOT NULL,                     -- the oldest occurrence not yet recorded or skipped
  note          TEXT,
  stopped_at    TEXT,                              -- MNY-16 Stop; NULL = live
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT,
  to_account_id TEXT REFERENCES accounts(id),      -- transfers only
  CHECK ((type = 'transfer') = (to_account_id IS NOT NULL)),
  CHECK (to_account_id IS NULL OR to_account_id <> account_id),
  CHECK (type <> 'transfer' OR category_id IS NULL)
);
INSERT INTO recurring_items_new (id, name, type, amount_cents, account_id, category_id, frequency, first_date,
                                 next_due, note, stopped_at, sort_order, created_at, updated_at, deleted_at)
  SELECT id, name, type, amount_cents, account_id, category_id, frequency, first_date,
         next_due, note, stopped_at, sort_order, created_at, updated_at, deleted_at
  FROM recurring_items;
DROP TABLE recurring_items;
ALTER TABLE recurring_items_new RENAME TO recurring_items;
CREATE INDEX ix_recurring_due ON recurring_items(next_due)
  WHERE deleted_at IS NULL AND stopped_at IS NULL;

-- transactions: a recorded recurring transfer is linked to its item (MNY-20), so a transfer may
-- now have a recurring_id (never a category). Rebuilt for that one CHECK.
CREATE TABLE transactions_new (
  id            TEXT PRIMARY KEY,                  -- UUID v7, newId()
  type          TEXT NOT NULL CHECK (type IN ('expense','income','transfer')),
  amount_cents  INTEGER NOT NULL CHECK (amount_cents BETWEEN 1 AND 99999999999),
  date          TEXT NOT NULL,                     -- logical date (SET-4), never after today
  account_id    TEXT NOT NULL REFERENCES accounts(id),   -- expense/income: the account; transfer: from
  to_account_id TEXT REFERENCES accounts(id),            -- transfer only
  category_id   TEXT REFERENCES money_categories(id),    -- expense/income only; NULL = Uncategorized
  recurring_id  TEXT REFERENCES recurring_items(id),     -- MNY-18, MNY-20 (kept if the item is deleted)
  description   TEXT CHECK (description IS NULL OR length(description) <= 200),
  note          TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT,
  CHECK ((type = 'transfer') = (to_account_id IS NOT NULL)),
  CHECK (to_account_id IS NULL OR to_account_id <> account_id),
  CHECK (type <> 'transfer' OR category_id IS NULL)
);
INSERT INTO transactions_new (id, type, amount_cents, date, account_id, to_account_id, category_id, recurring_id,
                              description, note, created_at, updated_at, deleted_at)
  SELECT id, type, amount_cents, date, account_id, to_account_id, category_id, recurring_id,
         description, note, created_at, updated_at, deleted_at
  FROM transactions;
DROP TABLE transactions;
ALTER TABLE transactions_new RENAME TO transactions;
CREATE INDEX ix_transactions_date ON transactions(date DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX ix_transactions_account ON transactions(account_id, date) WHERE deleted_at IS NULL;
CREATE INDEX ix_transactions_to_account ON transactions(to_account_id, date)
  WHERE deleted_at IS NULL AND to_account_id IS NOT NULL;
CREATE INDEX ix_transactions_category ON transactions(category_id, date) WHERE deleted_at IS NULL;
CREATE INDEX ix_transactions_recurring ON transactions(recurring_id, date)
  WHERE deleted_at IS NULL AND recurring_id IS NOT NULL;

-- Savings goals (SAV-1): a goal's linked accounts. The goal itself is stored as a numeric goal
-- in '$' (design §2.1); live rows here make it an account-balance goal.
CREATE TABLE goal_accounts (
  id          TEXT PRIMARY KEY,               -- naturalId('goal_account', goal_id, account_id)
  goal_id     TEXT NOT NULL REFERENCES goals(id),
  account_id  TEXT NOT NULL REFERENCES accounts(id),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE UNIQUE INDEX ux_goal_accounts ON goal_accounts(goal_id, account_id);
CREATE INDEX ix_goal_accounts_account ON goal_accounts(account_id) WHERE deleted_at IS NULL;
