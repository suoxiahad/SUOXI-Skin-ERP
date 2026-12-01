-- =============================================================================
-- Migration 0007: Clinic Operational Expenses Ledger for Financial Dashboard
-- =============================================================================

CREATE TABLE IF NOT EXISTS clinic_expenses (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  branch_name VARCHAR(255) NOT NULL DEFAULT '',
  category VARCHAR(80) NOT NULL,
  title VARCHAR(255) NOT NULL,
  amount_bdt NUMERIC(12, 2) NOT NULL CHECK (amount_bdt > 0),
  payment_method VARCHAR(30) NOT NULL DEFAULT 'cash',
  expense_date DATE NOT NULL,
  reference_no VARCHAR(120),
  notes TEXT,
  recorded_by_id TEXT,
  recorded_by_name VARCHAR(255) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_clinic_expenses_branch_date
  ON clinic_expenses(branch_id, expense_date DESC);

CREATE INDEX IF NOT EXISTS idx_clinic_expenses_category
  ON clinic_expenses(category, expense_date DESC);
