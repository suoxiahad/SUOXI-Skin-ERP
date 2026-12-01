-- =============================================================================
-- SUOXI Skin Care & Aesthetic Center ERP (Dhaka, Bangladesh)
-- PostgreSQL Migration 0009: Billing, Inventory & Clinic Store Integrity
--   - Persist supplier invoice_no on purchase_orders
--   - Supplier / PO settlement payments ledger (supplier_payments)
--   - Purchase return ledger (purchase_returns)
--   - Branch tracking on stock_adjustments
--   - Optional expiry_date tracking on clinic_store_items
-- =============================================================================

ALTER TABLE purchase_orders
  ADD COLUMN IF NOT EXISTS invoice_no VARCHAR(120);

CREATE TABLE IF NOT EXISTS supplier_payments (
  id TEXT PRIMARY KEY,
  payment_number VARCHAR(80) NOT NULL UNIQUE,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  purchase_order_id TEXT REFERENCES purchase_orders(id) ON DELETE SET NULL,
  branch_id TEXT REFERENCES branches(id),
  amount_bdt NUMERIC(12, 2) NOT NULL CHECK (amount_bdt > 0),
  method VARCHAR(40) NOT NULL DEFAULT 'bank_transfer',
  transaction_ref VARCHAR(150),
  paid_date DATE NOT NULL DEFAULT CURRENT_DATE,
  notes TEXT,
  paid_by_id TEXT,
  paid_by_name VARCHAR(255) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_supplier_payments_supplier
  ON supplier_payments(supplier_id, paid_date DESC);

CREATE INDEX IF NOT EXISTS idx_supplier_payments_po
  ON supplier_payments(purchase_order_id);

CREATE TABLE IF NOT EXISTS purchase_returns (
  id TEXT PRIMARY KEY,
  return_number VARCHAR(80) NOT NULL UNIQUE,
  purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id) ON DELETE RESTRICT,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  branch_id TEXT REFERENCES branches(id),
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_return_bdt NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total_return_bdt >= 0),
  reason TEXT NOT NULL DEFAULT '',
  returned_by_name VARCHAR(255) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_purchase_returns_po
  ON purchase_returns(purchase_order_id, created_at DESC);

ALTER TABLE stock_adjustments
  ADD COLUMN IF NOT EXISTS branch_id TEXT;

CREATE INDEX IF NOT EXISTS idx_stock_adjustments_branch
  ON stock_adjustments(branch_id, adjusted_at DESC);

ALTER TABLE clinic_store_items
  ADD COLUMN IF NOT EXISTS expiry_date DATE;
