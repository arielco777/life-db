-- Budgets (V1.3.1, design §2.1). A budget is a category (or the total) with amounts by month.

CREATE TABLE budgets (
  id          TEXT PRIMARY KEY,                    -- naturalId('budget', category_id ?? 'total')
  category_id TEXT REFERENCES money_categories(id), -- NULL = the total budget (BUD-2)
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE UNIQUE INDEX ux_budgets_category ON budgets(COALESCE(category_id, 'total'))
  WHERE deleted_at IS NULL;

CREATE TABLE budget_months (
  id           TEXT PRIMARY KEY,                   -- naturalId('budget_month', budget_id, from_month)
  budget_id    TEXT NOT NULL REFERENCES budgets(id),
  from_month   TEXT NOT NULL,                      -- 'YYYY-MM': applies from this month on (BUD-3)
  amount_cents INTEGER CHECK (amount_cents IS NULL OR amount_cents BETWEEN 1 AND 99999999999),
                                                   -- NULL = removed from this month on
  carry_over   INTEGER NOT NULL DEFAULT 0 CHECK (carry_over IN (0, 1)),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  deleted_at   TEXT
);
CREATE UNIQUE INDEX ux_budget_months ON budget_months(budget_id, from_month);
