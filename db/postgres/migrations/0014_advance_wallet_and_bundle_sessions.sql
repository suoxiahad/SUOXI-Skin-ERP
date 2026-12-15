-- Migration 0014: Patient Prepaid Advance Wallet Ledger & Multi-Treatment Bundle Tracking

ALTER TABLE patients
  ADD COLUMN IF NOT EXISTS advance_balance_bdt NUMERIC(12,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS patient_advance_transactions (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  patient_name VARCHAR(255) DEFAULT '',
  patient_phone VARCHAR(40) DEFAULT '',
  branch_id TEXT NOT NULL,
  branch_name VARCHAR(120) DEFAULT '',
  tx_type VARCHAR(24) NOT NULL, -- 'deposit' | 'deduction' | 'refund' | 'reversal'
  amount_bdt NUMERIC(12,2) NOT NULL CHECK (amount_bdt >= 0),
  balance_after_bdt NUMERIC(12,2) NOT NULL DEFAULT 0,
  method VARCHAR(32) NOT NULL DEFAULT 'cash',
  receipt_number VARCHAR(64) NOT NULL,
  transaction_ref VARCHAR(120),
  invoice_id TEXT,
  invoice_number VARCHAR(64),
  notes TEXT DEFAULT '',
  created_by VARCHAR(160) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pat_adv_tx_patient_date
  ON patient_advance_transactions (patient_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pat_adv_tx_branch_date
  ON patient_advance_transactions (branch_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pat_adv_tx_invoice
  ON patient_advance_transactions (invoice_id);
